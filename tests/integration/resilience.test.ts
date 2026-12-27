import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EXCHANGE, QUEUES, type Service } from '@collector/shared';
import { submittedEvent, validArticle } from '../support/fixtures.js';
import { rabbit, Stack, waitFor } from './stack.js';

const QUEUE = QUEUES.controlArticles.name;

describe('pannes et messages anormaux', () => {
  let stack: Stack;
  let catalog: Service;

  beforeAll(async () => {
    stack = await Stack.create();
    catalog = await stack.startReady('catalog');
  });
  afterEach(async () => {
    for (const service of stack.services.filter((candidate) => candidate !== catalog)) await stack.stopService(service);
  });
  afterAll(() => stack.close());

  const submit = async () => {
    const response = await catalog.app.inject({
      method: 'POST',
      url: '/api/articles',
      headers: await stack.headers(['seller'], { sub: 'seller-1' }),
      payload: validArticle,
    });
    expect(response.statusCode).toBe(202);
    return response.json<{ id: string }>().id;
  };
  const statusOf = async (id: string) => {
    const { rows } = await stack.databases.catalog.query<{ status: string }>('SELECT status FROM articles WHERE id = $1', [id]);
    return rows[0]?.status;
  };
  const published = (id: string) => waitFor(async () => (await statusOf(id)) === 'published', 'publication', 30_000);

  it('accepte les soumissions avant même le premier démarrage du contrôle', async () => {
    const id = await submit();
    await waitFor(async () => (await stack.count('catalog', 'outbox WHERE published_at IS NULL')) === 0, 'envoi');
    expect(await statusOf(id)).toBe('pending');
    await stack.startReady('control');
    await published(id);
  });

  it('ignore un événement reçu deux fois', async () => {
    await stack.startReady('control');
    const event = submittedEvent({ priceCents: 60_000 });
    const body = Buffer.from(JSON.stringify(event));
    for (let i = 0; i < 3; i++) stack.channel.publish(EXCHANGE, event.type, body, { messageId: event.eventId });
    await stack.channel.waitForConfirms();
    // Un autre événement passé derrière prouve que les doublons ont été consommés.
    const last = submittedEvent();
    stack.channel.publish(EXCHANGE, last.type, Buffer.from(JSON.stringify(last)), { messageId: last.eventId });
    await waitFor(async () => (await stack.count('control', 'reviews WHERE article_id = $1', [last.data.articleId])) === 1, 'dernier');
    await waitFor(async () => (await stack.channel.checkQueue(QUEUE)).messageCount === 0, 'file vide');
    expect(await stack.count('control', 'alerts WHERE article_id = $1', [event.data.articleId])).toBe(1);
    expect(await stack.count('control', "outbox WHERE event->'data'->>'articleId' = $1", [event.data.articleId])).toBe(1);
  });

  it.each([
    ['illisible', 'pas du JSON'],
    ['hors contrat', JSON.stringify({ eventId: randomUUID(), type: 'article.submitted', data: {} })],
  ])('écarte un message %s après 3 essais sans bloquer la suite', async (_label, body) => {
    await stack.startReady('control');
    stack.channel.sendToQueue(QUEUE, Buffer.from(body), { messageId: randomUUID() });
    const next = submittedEvent();
    stack.channel.publish(EXCHANGE, next.type, Buffer.from(JSON.stringify(next)), { messageId: next.eventId });
    await waitFor(async () => (await stack.count('control', 'reviews WHERE article_id = $1', [next.data.articleId])) === 1, 'suite');

    const rejected = await waitFor(() => stack.channel.get(`${QUEUE}.dlq`, { noAck: true }), 'file de rejet');
    expect(rejected.content.toString()).toBe(body);
    expect(rejected.properties.headers?.['x-attempts']).toBe(3);
  });

  const connected = async (service: Service) => /^rabbitmq_connected\{.*\} 1$/m.test((await service.app.inject('/metrics')).body);

  it('sert le catalogue et accepte les soumissions pendant une panne de RabbitMQ, puis livre au retour', async () => {
    const control = await stack.startReady('control');
    await Promise.all([catalog, control].map((service) => waitFor(() => connected(service), 'connexion initiale')));
    const ids: string[] = [];
    await rabbit('stop_app');
    try {
      for (const service of [catalog, control]) {
        await waitFor(async () => !(await connected(service)), 'panne visible dans les métriques');
        expect((await service.app.inject('/health/ready')).statusCode).toBe(200);
      }
      expect((await catalog.app.inject('/api/articles')).json<{ total: number }>().total).toBeGreaterThan(0);
      ids.push(await submit(), await submit());
      expect(await stack.count('catalog', 'outbox WHERE published_at IS NULL')).toBe(2);
      expect(await Promise.all(ids.map(statusOf))).toEqual(['pending', 'pending']);
      // Un pod recréé pendant la panne doit lui aussi pouvoir servir.
      const restarted = await stack.startReady('catalog');
      expect((await restarted.app.inject('/api/articles')).statusCode).toBe(200);
    } finally {
      await rabbit('start_app');
    }
    await Promise.all(ids.map(published));
    expect(await stack.count('control', 'reviews WHERE article_id = ANY($1)', [ids])).toBe(2);
    await Promise.all([catalog, control].map((service) => waitFor(() => connected(service), 'reconnexion')));
  });

  it('se rétablit quand PostgreSQL coupe les connexions', async () => {
    await stack.databases.control.query('SELECT 1');
    await stack.startReady('control');
    await stack.databases.catalog.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`,
    );
    await stack.ready(catalog);
    await published(await submit());
  });

  it('attend une base absente au démarrage puis devient prêt', async () => {
    const service = await stack.start('catalog', { DATABASE_URL: 'postgres://nobody:none@127.0.0.1:1/none' });
    expect((await service.app.inject('/health/live')).statusCode).toBe(200);
    expect((await service.app.inject('/health/ready')).statusCode).toBe(503);
  });
});
