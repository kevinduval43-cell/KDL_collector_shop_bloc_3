import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import amqp, { type ChannelModel, type ConfirmChannel } from 'amqplib';
import pg from 'pg';
import { inject } from 'vitest';
import { createService, loadConfig, QUEUES, type Service } from '@collector/shared';
import { catalogService } from '../../services/catalog/src/service.js';
import { controlService } from '../../services/control/src/service.js';
import { AUDIENCE, ISSUER, TestIdentityProvider, type TokenOverrides } from '../support/oidc.js';

const run = promisify(execFile);
const definitions = { catalog: catalogService, control: controlService };
export type ServiceName = keyof typeof definitions;

export async function waitFor<T>(
  probe: () => Promise<T | undefined | false>,
  what: string,
  timeoutMs = 15_000,
): Promise<T> {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit) {
    const value = await probe();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Délai dépassé : ${what}`);
}

/** Deux bases neuves et des files vidées pour chaque fichier de test. */
export class Stack {
  readonly services: Service[] = [];
  readonly databases: Record<ServiceName, pg.Pool>;

  private constructor(
    private readonly urls: Record<ServiceName, string>,
    readonly identity: TestIdentityProvider,
    private readonly connection: ChannelModel,
    readonly channel: ConfirmChannel,
  ) {
    this.databases = {
      catalog: new pg.Pool({ connectionString: urls.catalog, max: 2 }),
      control: new pg.Pool({ connectionString: urls.control, max: 2 }),
    };
    for (const pool of Object.values(this.databases)) pool.on('error', () => undefined);
  }

  static async create(): Promise<Stack> {
    const suffix = randomUUID().slice(0, 8);
    const admin = new pg.Client({ connectionString: inject('postgresUrl') });
    await admin.connect();
    const urls = {} as Record<ServiceName, string>;
    for (const name of ['catalog', 'control'] as const) {
      await admin.query(`CREATE DATABASE ${name}_${suffix}`);
      const url = new URL(inject('postgresUrl'));
      url.pathname = `/${name}_${suffix}`;
      urls[name] = url.toString();
    }
    await admin.end();

    const connection = await amqp.connect(inject('rabbitmqUrl'));
    connection.on('error', () => undefined);
    const channel = await connection.createConfirmChannel();
    channel.on('error', () => undefined);
    for (const { name } of Object.values(QUEUES)) {
      for (const queue of [name, `${name}.retry`, `${name}.dlq`]) await channel.deleteQueue(queue);
    }
    return new Stack(urls, await TestIdentityProvider.start(), connection, channel);
  }

  async start(name: ServiceName, env: NodeJS.ProcessEnv = {}): Promise<Service> {
    const config = loadConfig(
      {
        DATABASE_URL: this.urls[name],
        RABBITMQ_URL: inject('rabbitmqUrl'),
        OIDC_ISSUER: ISSUER,
        OIDC_AUDIENCE: AUDIENCE,
        OIDC_JWKS_URL: this.identity.jwksUrl,
        LOG_LEVEL: 'silent',
        OUTBOX_POLL_MS: '50',
        RETRY_DELAY_MS: '200',
        RATE_LIMIT_MAX: '10000',
        ...env,
      },
      { PORT: 0 },
    );
    const service = await createService(definitions[name], config);
    this.services.push(service);
    await service.start();
    return service;
  }

  async ready(service: Service): Promise<void> {
    await waitFor(async () => (await service.app.inject('/health/ready')).statusCode === 200, 'service prêt');
  }

  async startReady(name: ServiceName, env?: NodeJS.ProcessEnv): Promise<Service> {
    const service = await this.start(name, env);
    await this.ready(service);
    return service;
  }

  async stopService(service: Service): Promise<void> {
    this.services.splice(this.services.indexOf(service), 1);
    await service.stop();
  }

  async headers(roles: string[], overrides: TokenOverrides = {}) {
    return { authorization: `Bearer ${await this.identity.token({ roles, ...overrides })}` };
  }

  async count(name: ServiceName, sql: string, params: unknown[] = []): Promise<number> {
    const { rows } = await this.databases[name].query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, params);
    return rows[0]?.n ?? 0;
  }

  async close(): Promise<void> {
    await Promise.all(this.services.map((service) => service.stop()));
    await Promise.all(Object.values(this.databases).map((pool) => pool.end()));
    await this.connection.close().catch(() => undefined);
    await this.identity.stop();
  }
}

/** Vraie panne : l'application RabbitMQ s'arrête, les connexions tombent, les files durables restent. */
export async function rabbit(action: 'stop_app' | 'start_app'): Promise<void> {
  await run('docker', ['exec', inject('rabbitmqContainerId'), 'rabbitmqctl', action]);
}
