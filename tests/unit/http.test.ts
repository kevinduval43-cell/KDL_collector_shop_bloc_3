import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer, createLogger, createMetrics, loadConfig, UnavailableError } from '@collector/shared';
import { catalogService } from '../../services/catalog/src/service.js';
import { createTestApp, type TestApp } from '../support/app.js';

const limits = { BODY_LIMIT_BYTES: 65_536, RATE_LIMIT_MAX: 100, RATE_LIMIT_WINDOW_MS: 60_000, TRUSTED_PROXIES: 'loopback' };

describe('socle HTTP', () => {
  let test: TestApp;
  beforeAll(async () => {
    test = await createTestApp(catalogService, { rate: 5 });
  });
  afterAll(() => test.close());

  it('limite les requêtes par client, sans bloquer les sondes', async () => {
    const from = (ip: string, url = '/api/categories') => test.app.inject({ url, headers: { 'x-forwarded-for': ip } });
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await from('203.0.113.1')).statusCode);
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
    expect((await from('203.0.113.2')).statusCode).toBe(200);
    expect((await from('203.0.113.1', '/health/live')).statusCode).toBe(200);
    expect((await from('203.0.113.1', '/health/ready')).statusCode).toBe(200);
  });

  it.each([
    ['401 sans jeton', '/api/me/articles', undefined, 401],
    ['401 avec un jeton faux', '/api/me/articles', 'faux', 401],
    ['403 avec un mauvais rôle', '/api/me/articles', 'buyer', 403],
    ['404 sur une adresse inconnue', '/api/xyz', undefined, 404],
  ])('compte aussi les réponses %s', async (label, url, access, status) => {
    const authorization = access === 'buyer' ? (await test.headers('buyer')).authorization : access && `Bearer ${access}`;
    const headers = { 'x-forwarded-for': `203.0.113.${40 + label.length}`, ...(authorization ? { authorization } : {}) };
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await test.app.inject({ url, headers })).statusCode);
    expect(codes).toEqual([status, status, status, status, status, 429, 429]);
  });

  describe('avec un X-Forwarded-For forgé, différent à chaque requête', () => {
    const TRAEFIK = '10.244.0.5';
    const flood = async (remoteAddress: string, header: (fake: string) => string) => {
      const codes = [];
      for (let i = 1; i <= 6; i++) {
        const response = await test.app.inject({
          url: '/api/categories',
          remoteAddress,
          headers: { 'x-forwarded-for': header(`198.51.100.${i}`) },
        });
        codes.push(response.statusCode);
      }
      return codes;
    };
    const limited = [200, 200, 200, 200, 200, 429];

    it('limite un client direct, qui n’est pas un mandataire de confiance', async () => {
      expect(await flood('203.0.113.20', (fake) => fake)).toEqual(limited);
    });
    it('ne retient derrière Traefik que l’adresse ajoutée par Traefik', async () => {
      expect(await flood(TRAEFIK, (fake) => `${fake}, 203.0.113.21`)).toEqual(limited);
    });
    it('résiste aussi quand le client a une adresse privée', async () => {
      expect(await flood(TRAEFIK, (fake) => `${fake}, 10.0.0.77`)).toEqual(limited);
    });
    it('compte séparément les vrais clients de Traefik', async () => {
      expect(await flood(TRAEFIK, (fake) => fake)).toEqual(Array(6).fill(200));
    });
  });

  it('pose les en-têtes de sécurité et reprend un identifiant de corrélation sain', async () => {
    const get = (id: string) => test.app.inject({ url: '/api/inconnu', headers: { 'x-request-id': id, 'x-forwarded-for': '203.0.113.3' } });
    const response = await get('trace-12345');
    expect(response.statusCode).toBe(404);
    expect(response.headers).toMatchObject({ 'x-request-id': 'trace-12345', 'x-content-type-options': 'nosniff' });
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect((await get('a b\u00e9 {injection}')).headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuse un corps trop gros, mal formé ou d’un autre type', async () => {
    const post = async (payload: string, type: string) =>
      (await test.app.inject({ method: 'POST', url: '/api/articles', payload, headers: { ...(await test.headers('seller')), 'content-type': type, 'x-forwarded-for': '203.0.113.4' } })).statusCode;
    expect(await post(JSON.stringify({ title: 'x'.repeat(70_000) }), 'application/json')).toBe(413);
    expect(await post('{', 'application/json')).toBe(400);
    expect(await post('<a/>', 'application/xml')).toBe(415);
  });

  it('mesure les requêtes par route et non par adresse', async () => {
    await test.app.inject({ url: '/api/articles/7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0099', headers: { 'x-forwarded-for': '203.0.113.5' } });
    const metrics = (await test.app.inject('/metrics')).body;
    const count = metrics.split('\n').find((line) => line.startsWith('http_request_duration_seconds_count') && line.includes('/articles/:id'));
    for (const part of ['method="GET"', 'route="/api/articles/:id"', 'status_code="404"', '} 1']) expect(count).toContain(part);
    expect(metrics.includes('1c1b6a3e0099')).toBe(false);
  });
});

it('masque une erreur interne, signale une dépendance absente, et ne journalise pas le jeton', async () => {
  const lines: string[] = [];
  const app = await buildServer({
    config: limits,
    logger: createLogger('test', 'info', { write: (line) => void lines.push(line) }),
    metrics: createMetrics('test'),
    checkReady: () => Promise.reject(new UnavailableError('Arrêt en cours.')),
    routes: (server) => {
      server.get('/bug', () => Promise.reject(new Error('mot de passe interne')));
      server.get('/down', () => Promise.reject(new UnavailableError()));
    },
  });
  const bug = await app.inject({ url: '/bug', headers: { authorization: 'Bearer jeton-secret' } });
  expect(bug.statusCode).toBe(500);
  expect(bug.body).not.toContain('mot de passe');
  expect((await app.inject('/down')).headers['retry-after']).toBe('5');
  const ready = await app.inject('/health/ready');
  expect([ready.statusCode, ready.json()]).toEqual([503, { status: 'unavailable', reason: 'Arrêt en cours.' }]);
  expect(lines.join('')).toContain('"statusCode":500');
  expect(lines.join('')).not.toContain('jeton-secret');
  await app.close();
});

describe('configuration', () => {
  const env = {
    DATABASE_URL: 'postgres://u:motdepasse@db/x',
    RABBITMQ_URL: 'amqp://u:p@mq',
    OIDC_ISSUER: 'https://id.test/realm',
    OIDC_JWKS_URL: 'http://id/certs',
    OIDC_AUDIENCE: 'collector-api',
  };
  it('applique les valeurs par défaut', () => {
    expect(loadConfig(env, { PORT: 3001 })).toMatchObject({ PORT: 3001, RATE_LIMIT_MAX: 300 });
    expect(loadConfig({ ...env, PORT: '4000' }, { PORT: 3001 }).PORT).toBe(4000);
  });
  it('nomme les variables fautives sans montrer leur valeur', () => {
    const load = () => loadConfig({ ...env, DATABASE_URL: 'mysql://u:motdepasse@db', OIDC_AUDIENCE: undefined }, { PORT: 1 });
    expect(load).toThrow(/DATABASE_URL, OIDC_AUDIENCE/);
    expect(load).not.toThrow(/motdepasse/);
  });
});
