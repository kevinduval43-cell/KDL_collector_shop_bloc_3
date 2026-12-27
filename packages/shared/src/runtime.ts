import type { FastifyInstance } from 'fastify';
import { createGuards, createTokenVerifier, remoteKeys, type Guards } from './auth.js';
import { Broker, type EventHandler, type QueueName } from './broker.js';
import type { ServiceConfig } from './config.js';
import { MESSAGING_MIGRATION, PgDatabase, runMigrations, type Database, type Migration } from './db.js';
import { UnavailableError } from './errors.js';
import { buildServer } from './http.js';
import { createLogger, type Logger } from './logger.js';
import { createMetrics, type Metrics } from './metrics.js';
import { OutboxRelay } from './outbox.js';

const SHUTDOWN_TIMEOUT_MS = 20_000;

export interface ServiceContext {
  db: Database;
  guards: Guards;
  logger: Logger;
  metrics: Metrics;
}

export interface ServiceDefinition {
  name: string;
  migrations: Migration[];
  /** Construit les routes et le consommateur à partir des dépendances partagées. */
  setup: (context: ServiceContext) => {
    routes: (app: FastifyInstance) => void;
    queue: QueueName;
    handler: EventHandler;
  };
}

export interface Service {
  app: FastifyInstance;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export async function createService(definition: ServiceDefinition, config: ServiceConfig): Promise<Service> {
  const logger = createLogger(definition.name, config.LOG_LEVEL);
  const metrics = createMetrics(definition.name);
  const db = new PgDatabase(config.DATABASE_URL, config.DB_POOL_MAX, logger);
  const broker = new Broker({
    url: config.RABBITMQ_URL,
    retryDelayMs: config.RETRY_DELAY_MS,
    logger,
    metrics,
  });
  const relay = new OutboxRelay(db, broker, logger, metrics, config.OUTBOX_POLL_MS);
  const guards = createGuards(
    createTokenVerifier({
      issuer: config.OIDC_ISSUER,
      audience: config.OIDC_AUDIENCE,
      keys: remoteKeys(config.OIDC_JWKS_URL),
    }),
  );

  const { routes, queue, handler } = definition.setup({ db, guards, logger, metrics });
  broker.subscribe(queue, handler);

  let migrated = false;
  let stopping = false;

  const app = await buildServer({
    config,
    logger,
    metrics,
    routes,
    checkReady: async () => {
      if (stopping) throw new UnavailableError('Arrêt en cours.');
      if (!migrated) throw new UnavailableError('Base de données en préparation.');
      // Le broker n'est pas exigé : l'outbox garde les événements pendant sa panne.
      await db.query('SELECT 1');
    },
  });

  const migrate = async (): Promise<void> => {
    while (!stopping) {
      try {
        const applied = await runMigrations(db, [MESSAGING_MIGRATION, ...definition.migrations]);
        migrated = true;
        logger.info({ applied }, 'base de données à jour');
        return;
      } catch (error) {
        logger.warn({ err: error }, 'migration impossible, nouvel essai');
        await new Promise((resolve) => setTimeout(resolve, config.RETRY_DELAY_MS));
      }
    }
  };

  let background: Promise<void> = Promise.resolve();

  return {
    app,
    async start() {
      // Le port s'ouvre d'abord : la sonde de vie répond même si la base tarde.
      await app.listen({ host: '0.0.0.0', port: config.PORT });
      logger.info({ port: config.PORT }, 'service démarré');
      background = migrate().then(async () => {
        if (stopping) return;
        relay.start();
        await broker.start();
      });
    },
    async stop() {
      stopping = true;
      await app.close();
      await background;
      await relay.stop();
      await broker.close();
      await db.close();
    },
  };
}

/** Point d'entrée d'un conteneur : démarre, puis s'arrête proprement sur signal. */
export async function runService(service: Service): Promise<void> {
  const shutdown = () => {
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    service.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  await service.start();
}
