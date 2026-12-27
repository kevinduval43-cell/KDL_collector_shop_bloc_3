import { randomUUID } from 'node:crypto';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import proxyAddr from '@fastify/proxy-addr';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { ServiceConfig } from './config.js';
import { AppError, UnavailableError } from './errors.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';

export interface HttpOptions {
  config: Pick<
    ServiceConfig,
    'BODY_LIMIT_BYTES' | 'RATE_LIMIT_MAX' | 'RATE_LIMIT_WINDOW_MS' | 'TRUSTED_PROXIES'
  >;
  logger: Logger;
  metrics: Metrics;
  /** Rejette si une dépendance manque. */
  checkReady: () => Promise<void>;
  routes: (app: FastifyInstance) => void;
}

/**
 * Seul le voisin direct (Traefik) peut annoncer l'adresse du client, qu'il ajoute en dernier dans
 * X-Forwarded-For. Les valeurs précédentes viennent du client : elles sont ignorées, même privées.
 */
export function trustNearestProxy(trusted: string): (address: string, hop: number) => boolean {
  const isTrusted = proxyAddr.compile(trusted.split(',').map((range) => range.trim()));
  return (address, hop) => hop === 0 && isTrusted(address, hop);
}

const isProbe = (route = '') => route.startsWith('/health/') || route === '/metrics';

const CORRELATION_ID = /^[\w.-]{8,128}$/;

function toAppError(error: FastifyError | AppError): AppError {
  if (error instanceof AppError) return error;
  switch (error.statusCode) {
    case 413:
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Requête trop volumineuse.');
    case 415:
      return new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Le corps doit être au format JSON.');
    case 429:
      return new AppError(429, 'TOO_MANY_REQUESTS', 'Trop de requêtes, réessayez dans un instant.');
  }
  if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
    return new AppError(400, 'VALIDATION_ERROR', 'Requête invalide.');
  }
  return new AppError(500, 'INTERNAL_ERROR', 'Erreur interne.');
}

export async function buildServer(options: HttpOptions): Promise<FastifyInstance> {
  const { config, logger, metrics } = options;
  const app = Fastify({
    logger: false,
    bodyLimit: config.BODY_LIMIT_BYTES,
    trustProxy: trustNearestProxy(config.TRUSTED_PROXIES),
    requestTimeout: 15_000,
    genReqId: (request) => {
      const received = request.headers['x-request-id'];
      return typeof received === 'string' && CORRELATION_ID.test(received) ? received : randomUUID();
    },
  });

  app.decorateRequest('user', null);

  app.addHook('onRequest', async (request, reply) => {
    void reply.header('x-request-id', request.id);
  });
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'not_found';
    if (isProbe(route)) return;
    metrics.httpDuration.observe(
      { method: request.method, route, status_code: reply.statusCode },
      reply.elapsedTime / 1000,
    );
    logger.info(
      {
        correlationId: request.id,
        method: request.method,
        route,
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      'requête traitée',
    );
  });

  app.setErrorHandler<FastifyError | AppError>((error, request, reply) => {
    const known = toAppError(error);
    if (known.statusCode >= 500) {
      logger.error({ err: error, correlationId: request.id }, 'échec de la requête');
    }
    if (known.statusCode === 401) void reply.header('www-authenticate', 'Bearer');
    if (known instanceof UnavailableError) void reply.header('retry-after', '5');
    return reply.code(known.statusCode).send({
      error: { code: known.code, message: known.message, details: known.details },
      correlationId: request.id,
    });
  });
  app.setNotFoundHandler(() => {
    throw new AppError(404, 'NOT_FOUND', 'Ressource introuvable.');
  });

  await app.register(helmet, {
    // HSTS relève de l'entrée TLS (Traefik), pas d'un service en HTTP interne.
    strictTransportSecurity: false,
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] }, useDefaults: false },
  });
  // Garde globale, donc exécutée avant l'authentification des routes et pour les adresses inconnues :
  // les réponses 401, 403 et 404 comptent aussi, ce qui freine les essais de jetons.
  await app.register(rateLimit, { global: false });
  const limit = app.rateLimit({ max: config.RATE_LIMIT_MAX, timeWindow: config.RATE_LIMIT_WINDOW_MS });
  app.addHook('onRequest', async function (request, reply) {
    if (!isProbe(request.routeOptions.url)) await limit.call(this, request, reply);
  });

  app.get('/health/live', () => ({ status: 'ok' }));
  app.get('/health/ready', async (_request, reply) => {
    try {
      await options.checkReady();
      return { status: 'ok' };
    } catch (error) {
      const reason = error instanceof AppError ? error.message : 'Base de données injoignable.';
      return reply.code(503).send({ status: 'unavailable', reason });
    }
  });
  app.get('/metrics', async (_request, reply) => {
    return reply.type(metrics.registry.contentType).send(await metrics.registry.metrics());
  });

  options.routes(app);
  return app;
}
