import { z } from 'zod';

const integer = (fallback: number, min = 0) => z.coerce.number().int().min(min).default(fallback);

const schema = z.object({
  PORT: integer(3000),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//),
  RABBITMQ_URL: z.string().regex(/^amqps?:\/\//),
  OIDC_ISSUER: z.url(),
  OIDC_JWKS_URL: z.url(),
  OIDC_AUDIENCE: z.string().min(1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  RATE_LIMIT_MAX: integer(300, 1),
  RATE_LIMIT_WINDOW_MS: integer(60_000, 1000),
  BODY_LIMIT_BYTES: integer(65_536, 1024),
  /** Adresses des mandataires de confiance (Traefik) : le réseau privé du cluster par défaut. */
  TRUSTED_PROXIES: z.string().min(1).default('loopback,uniquelocal'),
  DB_POOL_MAX: integer(10, 2),
  OUTBOX_POLL_MS: integer(500, 10),
  RETRY_DELAY_MS: integer(1000, 10),
});

export type ServiceConfig = z.infer<typeof schema>;

/** Échoue au démarrage, sans jamais afficher la valeur des variables. */
export function loadConfig(env: NodeJS.ProcessEnv, defaults: { PORT: number }): ServiceConfig {
  const result = schema.safeParse({ ...env, PORT: env.PORT ?? defaults.PORT });
  if (result.success) return result.data;
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
  throw new Error(`Configuration invalide ou absente : ${names.join(', ')}`);
}
