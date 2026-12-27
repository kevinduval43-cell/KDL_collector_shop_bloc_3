import type { FastifyInstance } from 'fastify';
import {
  createGuards,
  createLogger,
  createMetrics,
  createTokenVerifier,
  buildServer,
  remoteKeys,
  type Database,
  type EventHandler,
  type Metrics,
  type ServiceDefinition,
} from '@collector/shared';
import { AUDIENCE, ISSUER, TestIdentityProvider } from './oidc.js';
import { createTestDatabase } from './pglite.js';

export interface TestApp {
  app: FastifyInstance;
  db: Database;
  handler: EventHandler;
  metrics: Metrics;
  headers: (role: string | string[], sub?: string) => Promise<{ authorization: string }>;
  close: () => Promise<void>;
}

/** Service complet sans broker : vraies routes, vrai SQL, vrais jetons. */
export async function createTestApp(definition: ServiceDefinition, limits: { rate?: number } = {}): Promise<TestApp> {
  const identity = await TestIdentityProvider.start();
  const db = await createTestDatabase(definition.migrations);
  const logger = createLogger('test', 'silent');
  const metrics = createMetrics('test');
  const guards = createGuards(createTokenVerifier({ issuer: ISSUER, audience: AUDIENCE, keys: remoteKeys(identity.jwksUrl) }));
  const { routes, handler } = definition.setup({ db, guards, logger, metrics });
  const app = await buildServer({
    config: { BODY_LIMIT_BYTES: 65_536, RATE_LIMIT_MAX: limits.rate ?? 100_000, RATE_LIMIT_WINDOW_MS: 60_000, TRUSTED_PROXIES: 'loopback,uniquelocal' },
    logger,
    metrics,
    routes,
    checkReady: async () => void (await db.query('SELECT 1')),
  });
  return {
    app,
    db,
    handler,
    metrics,
    headers: async (role, sub = 'user-1') => ({
      authorization: `Bearer ${await identity.token({ roles: [role].flat(), sub })}`,
    }),
    close: async () => {
      await app.close();
      await db.close();
      await identity.stop();
    },
  };
}
