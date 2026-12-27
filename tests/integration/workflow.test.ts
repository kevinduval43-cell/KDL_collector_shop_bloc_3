import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Service } from '@collector/shared';
import { validArticle } from '../support/fixtures.js';
import { Stack, waitFor } from './stack.js';

describe('parcours complet avec PostgreSQL et RabbitMQ', () => {
  let stack: Stack;
  let catalog: Service;
  let control: Service;

  beforeAll(async () => {
    stack = await Stack.create();
    // Deux réplicas de chaque service, démarrés ensemble : migrations et relais concurrents.
    const started = await Promise.all([
      stack.start('catalog'),
      stack.start('catalog'),
      stack.start('control'),
      stack.start('control'),
    ]);
    await Promise.all(started.map((service) => stack.ready(service)));
    [catalog, , control] = started as [Service, Service, Service, Service];
  });
  afterAll(() => stack.close());

  const submit = async (body: object, sub = 'seller-1') => {
    const response = await catalog.app.inject({
      method: 'POST',
      url: '/api/articles',
      headers: await stack.headers(['seller'], { sub }),
      payload: body,
    });
    expect(response.statusCode).toBe(202);
    return response.json<{ id: string; status: string }>();
  };

  const decided = (id: string, sub = 'seller-1') =>
    waitFor(async () => {
      const response = await catalog.app.inject({ url: '/api/me/articles', headers: await stack.headers(['seller'], { sub }) });
      const article = response.json<{ items: { id: string; status: string; reasons: string[] }[] }>().items.find((item) => item.id === id);
      return article?.status !== 'pending' && article;
    }, 'décision du contrôle', 5000);

  it('n’applique les migrations qu’une fois', async () => {
    expect(await stack.count('catalog', 'schema_migrations')).toBe(3);
    expect(await stack.count('catalog', "articles WHERE seller_id = 'demo-collector'")).toBe(8);
  });

  it('publie un article conforme en moins de 5 secondes', async () => {
    const { id, status } = await submit(validArticle);
    expect(status).toBe('pending');
    expect(await decided(id)).toMatchObject({ status: 'published', reasons: [] });
    expect((await catalog.app.inject(`/api/articles/${id}`)).statusCode).toBe(200);
  });

  it('refuse un article avec tous ses motifs et alerte sur le prix', async () => {
    const { id } = await submit({
      ...validArticle,
      description: 'jean (at) mail point fr',
      photos: [],
      priceCents: 9_000_000,
    });
    expect(await decided(id)).toMatchObject({
      status: 'rejected',
      reasons: ['PHOTO_MISSING', 'DESCRIPTION_TOO_SHORT', 'CONTACT_INFO', 'PRICE_SUSPICIOUS'],
    });
    expect((await catalog.app.inject(`/api/articles/${id}`)).statusCode).toBe(404);
    expect(await stack.count('control', 'alerts WHERE article_id = $1', [id])).toBe(1);
  });

  it('prévient l’abonné et l’administrateur d’une forte variation', async () => {
    const { id } = await submit(validArticle);
    await decided(id);
    const buyer = await stack.headers(['buyer'], { sub: 'buyer-1' });
    await catalog.app.inject({ method: 'PUT', url: `/api/articles/${id}/interest`, headers: buyer });
    const change = await catalog.app.inject({
      method: 'PATCH',
      url: `/api/articles/${id}/price`,
      headers: await stack.headers(['seller'], { sub: 'seller-1' }),
      payload: { priceCents: 5_000 },
    });
    expect(change.statusCode).toBe(200);

    const notifications = await catalog.app.inject({ url: '/api/me/notifications', headers: buyer });
    expect(notifications.json()).toMatchObject({ items: [{ articleId: id, oldPriceCents: 12_000, newPriceCents: 5_000 }] });

    const admin = await stack.headers(['admin']);
    const alert = await waitFor(async () => {
      const response = await control.app.inject({ url: '/api/control/alerts', headers: admin });
      return response.json<{ items: { articleId: string }[] }>().items.find((item) => item.articleId === id);
    }, 'alerte de prix');
    expect(alert).toMatchObject({ code: 'PRICE_JUMP', oldPriceCents: 12_000, priceCents: 5_000 });
  });

  it('alerte quand des hausses répétées de 49 % dépassent le plafond, sans retirer l’article', async () => {
    const { id } = await submit({ ...validArticle, priceCents: 20_000 });
    await decided(id);
    const headers = await stack.headers(['seller'], { sub: 'seller-1' });
    for (const priceCents of [29_800, 44_402, 66_158]) {
      const response = await catalog.app.inject({ method: 'PATCH', url: `/api/articles/${id}/price`, headers, payload: { priceCents } });
      expect(response.statusCode).toBe(200);
    }
    await waitFor(async () => (await stack.count('control', 'alerts WHERE article_id = $1', [id])) > 0, 'alerte de plafond');
    await waitFor(async () => (await stack.count('catalog', 'outbox WHERE published_at IS NULL')) === 0, 'envoi');
    const { rows } = await stack.databases.control.query('SELECT code, price_cents FROM alerts WHERE article_id = $1', [id]);
    expect(rows).toEqual([{ code: 'PRICE_SUSPICIOUS', price_cents: 66_158 }]);
    expect((await catalog.app.inject(`/api/articles/${id}`)).json()).toMatchObject({ priceCents: 66_158 });
  });

  it('ne perd ni ne double aucun événement avec plusieurs réplicas', async () => {
    const articles = await Promise.all(Array.from({ length: 40 }, () => submit(validArticle, 'seller-bulk')));
    await Promise.all(articles.map(({ id }) => decided(id, 'seller-bulk')));
    const ids = articles.map(({ id }) => id);
    expect(await stack.count('control', 'reviews WHERE article_id = ANY($1)', [ids])).toBe(40);
    expect(await stack.count('control', "outbox WHERE event->'data'->>'articleId' = ANY($1)", [ids])).toBe(40);
    expect(await stack.count('catalog', 'articles WHERE id = ANY($1) AND status = $2', [ids, 'published'])).toBe(40);
  });

  it('enregistre la chaîne exacte des prix lors de changements simultanés', async () => {
    const { id } = await submit(validArticle, 'seller-race');
    await decided(id, 'seller-race');
    const headers = await stack.headers(['seller'], { sub: 'seller-race' });
    const prices = [11_000, 11_500, 12_500, 13_000, 13_500];
    await Promise.all(
      prices.map((priceCents) =>
        catalog.app.inject({ method: 'PATCH', url: `/api/articles/${id}/price`, headers, payload: { priceCents } }),
      ),
    );
    const { rows } = await stack.databases.catalog.query<{ from: number; to: number }>(
      `SELECT (event->'data'->>'oldPriceCents')::int AS from, (event->'data'->>'newPriceCents')::int AS to
       FROM outbox WHERE event->>'type' = 'article.price_changed' AND event->'data'->>'articleId' = $1 ORDER BY id`,
      [id],
    );
    expect(rows.map((row) => row.to).sort()).toEqual([...prices].sort());
    expect(rows.map((row) => row.from)).toEqual([12_000, ...rows.slice(0, -1).map((row) => row.to)]);
  });
});
