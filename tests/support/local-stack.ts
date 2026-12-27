/**
 * Pile complète et jetable, sans Kubernetes : PostgreSQL, RabbitMQ, Keycloak, les deux services
 * et l'image du front (à construire avant : docker build -f web/Dockerfile -t collector/web:local .).
 *
 *   npm run stack:local                          garde la pile ouverte
 *   npm run stack:local -- npx playwright test   lance la commande, puis arrête tout
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, request } from 'node:http';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer } from '@testcontainers/rabbitmq';
import { GenericContainer, Wait } from 'testcontainers';
import { createService, loadConfig } from '@collector/shared';
import { catalogService } from '../../services/catalog/src/service.js';
import { controlService } from '../../services/control/src/service.js';
import { KEYCLOAK_IMAGE, POSTGRES_IMAGE, RABBITMQ_IMAGE } from './images.js';

const PORT = Number(process.env.STACK_PORT ?? 4173);
const ORIGIN = `http://${process.env.STACK_HOST ?? 'localhost'}:${PORT}`;
const WEB_IMAGE = process.env.WEB_IMAGE ?? 'collector/web:local';
const secret = () => randomBytes(12).toString('hex');

const accounts = [
  { username: 'vendeur', role: 'seller', env: 'DEMO_SELLER', password: secret() },
  { username: 'acheteur', role: 'buyer', env: 'DEMO_BUYER', password: secret() },
  { username: 'admin', role: 'admin', env: 'DEMO_ADMIN', password: secret() },
];

const realm = {
  realm: 'collector',
  enabled: true,
  sslRequired: 'none',
  accessTokenLifespan: 300,
  internationalizationEnabled: true,
  supportedLocales: ['fr', 'en'],
  defaultLocale: 'fr',
  roles: { realm: accounts.map(({ role }) => ({ name: role })) },
  clients: [
    {
      clientId: 'collector-web',
      publicClient: true,
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      redirectUris: [`${ORIGIN}/`],
      webOrigins: [ORIGIN],
      attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': `${ORIGIN}/` },
      protocolMappers: [
        {
          name: 'audience-collector-api',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-audience-mapper',
          config: { 'included.custom.audience': 'collector-api', 'access.token.claim': 'true' },
        },
      ],
    },
  ],
  users: accounts.map(({ username, role, password }) => ({
    username,
    enabled: true,
    emailVerified: true,
    email: `${username}@example.test`,
    firstName: username,
    lastName: 'Démo',
    credentials: [{ type: 'password', value: password, temporary: false }],
    realmRoles: [role],
  })),
};

const cleanups: (() => Promise<unknown>)[] = [];
const cleanup = async () => {
  for (const stop of cleanups.reverse()) await stop().catch((error: unknown) => console.error(error));
};

async function start(): Promise<void> {
  const postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  cleanups.push(() => postgres.stop());
  const rabbitmq = await new RabbitMQContainer(RABBITMQ_IMAGE).start();
  cleanups.push(() => rabbitmq.stop());
  const web = await new GenericContainer(WEB_IMAGE).withExposedPorts(8080).start();
  cleanups.push(() => web.stop());
  const keycloak = await new GenericContainer(KEYCLOAK_IMAGE)
    .withCommand(['start-dev', '--import-realm'])
    .withEnvironment({
      KC_HTTP_RELATIVE_PATH: '/auth',
      KC_HOSTNAME: `${ORIGIN}/auth`,
      KC_HOSTNAME_BACKCHANNEL_DYNAMIC: 'true',
      JAVA_OPTS_KC_HEAP: '-Xms64m -Xmx384m',
    })
    .withCopyContentToContainer([{ content: JSON.stringify(realm), target: '/opt/keycloak/data/import/realm.json' }])
    .withExposedPorts(8080)
    .withWaitStrategy(Wait.forHttp('/auth/realms/collector', 8080))
    .withStartupTimeout(240_000)
    .start();
  cleanups.push(() => keycloak.stop());

  await postgres.exec(['createdb', '-U', postgres.getUsername(), 'control']);
  const keycloakPort = keycloak.getMappedPort(8080);
  const services = { catalog: { definition: catalogService, port: 3100 }, control: { definition: controlService, port: 3101 } };
  for (const [name, { definition, port }] of Object.entries(services)) {
    const database = new URL(postgres.getConnectionUri());
    if (name === 'control') database.pathname = '/control';
    const config = loadConfig(
      {
        DATABASE_URL: database.toString(),
        RABBITMQ_URL: rabbitmq.getAmqpUrl().replace('amqp://', 'amqp://guest:guest@'),
        OIDC_ISSUER: `${ORIGIN}/auth/realms/collector`,
        OIDC_JWKS_URL: `http://localhost:${keycloakPort}/auth/realms/collector/protocol/openid-connect/certs`,
        OIDC_AUDIENCE: 'collector-api',
        LOG_LEVEL: 'warn',
        RATE_LIMIT_MAX: '5000',
      },
      { PORT: port },
    );
    const service = await createService(definition, config);
    await service.start();
    cleanups.push(() => service.stop());
  }

  // Même répartition que l'Ingress de production.
  const targets: [string, number][] = [
    ['/api/control', services.control.port],
    ['/api', services.catalog.port],
    ['/auth', keycloakPort],
    ['/', web.getMappedPort(8080)],
  ];
  const proxy = createServer((incoming, outgoing) => {
    const [, port] = targets.find(([prefix]) => (incoming.url ?? '/').startsWith(prefix))!;
    const upstream = request(
      { host: 'localhost', port, path: incoming.url, method: incoming.method, headers: incoming.headers },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    upstream.on('error', () => outgoing.writeHead(502).end());
    incoming.pipe(upstream);
  });
  await new Promise<void>((resolve) => proxy.listen(PORT, resolve));
  cleanups.push(async () => {
    proxy.closeAllConnections();
    proxy.close();
  });
}

try {
  await start();
  const env = Object.fromEntries(
    accounts.flatMap(({ env: prefix, username, password }) => [
      [`${prefix}_USER`, username],
      [`${prefix}_PASSWORD`, password],
    ]),
  );
  const [command, ...args] = process.argv.slice(2);
  if (command) {
    const child = spawn(command, args, { stdio: 'inherit', shell: true, env: { ...process.env, ...env, BASE_URL: ORIGIN } });
    process.exitCode = await new Promise<number>((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
  } else {
    // Mots de passe tirés au hasard, valables pour cette pile jetable seulement.
    console.log(`\n${ORIGIN}\n`, env, '\nCtrl+C pour arrêter.');
    await new Promise((resolve) => process.once('SIGINT', resolve));
  }
} finally {
  await cleanup();
}
