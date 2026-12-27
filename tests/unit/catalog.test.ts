import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEvent, createLogger, type DomainEvent, type ReasonCode } from '@collector/shared';
import { catalogService } from '../../services/catalog/src/service.js';
import { createTestApp, type TestApp } from '../support/app.js';
import { validArticle } from '../support/fixtures.js';

const logger = createLogger('test', 'silent');

describe('API du catalogue', () => {
  let test: TestApp;
  beforeAll(async () => {
    test = await createTestApp(catalogService);
  });
  afterAll(() => test.close());

  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, role?: string | string[], payload?: object, sub?: string) =>
    test.app.inject({ method, url, payload, headers: role ? await test.headers(role, sub) : {} });
  const create = async (sub = 'seller-1') => (await call('POST', '/api/articles', 'seller', validArticle, sub)).json<{ id: string }>().id;
  const review = (articleId: string, reasons: ReasonCode[] = []) => {
    const event = createEvent('article.reviewed', { articleId, decision: reasons.length ? 'rejected' : 'approved', reasons }, 'c-1');
    return { event, run: () => test.handler(event, logger) };
  };
  const publish = async (sub?: string) => {
    const id = await create(sub);
    await review(id).run();
    return id;
  };
  const outbox = async (type: string, articleId: string) => {
    const { rows } = await test.db.query<{ event: DomainEvent }>(
      `SELECT event FROM outbox WHERE event->>'type' = $1 AND event->'data'->>'articleId' = $2 ORDER BY id`,
      [type, articleId],
    );
    return rows.map((row) => row.event);
  };

  it('crée un article en contrôle, invisible, avec son événement', async () => {
    const response = await call('POST', '/api/articles', 'seller', validArticle, 'seller-1');
    expect(response.statusCode).toBe(202);
    const article = response.json<{ id: string }>();
    expect(article).toMatchObject({ status: 'pending', commissionCents: 600, reasons: [] });
    expect((await call('GET', `/api/articles/${article.id}`)).statusCode).toBe(404);
    expect((await call('GET', `/api/articles/${article.id}`, 'buyer', undefined, 'other')).statusCode).toBe(404);
    expect((await call('GET', `/api/articles/${article.id}`, 'seller', undefined, 'seller-1')).statusCode).toBe(200);
    const [event] = await outbox('article.submitted', article.id);
    expect(event).toMatchObject({ correlationId: response.headers['x-request-id'], data: { sellerId: 'seller-1', referenceMaxCents: 50_000 } });
  });

  it.each([
    ['POST', '/api/articles', 'buyer'],
    ['GET', '/api/me/articles', 'buyer'],
    ['PATCH', '/api/articles/7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0001/price', 'buyer'],
    ['PUT', '/api/articles/7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0001/interest', 'seller'],
    ['POST', '/api/admin/categories', 'seller'],
  ] as const)('%s %s : 401 sans jeton, 403 pour %s', async (method, url, role) => {
    const anonymous = await call(method, url);
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.headers['www-authenticate']).toBe('Bearer');
    expect((await call(method, url, role)).statusCode).toBe(403);
  });

  it('exige une connexion pour les notifications et refuse un en-tête mal formé', async () => {
    expect((await call('GET', '/api/me/notifications')).statusCode).toBe(401);
    const response = await test.app.inject({ url: '/api/me/notifications', headers: { authorization: 'Basic abc' } });
    expect(response.statusCode).toBe(401);
  });

  it.each([
    ['titre absent', { title: undefined }],
    ['titre vide', { title: '   ' }],
    ['prix nul', { priceCents: 0 }],
    ['prix décimal', { priceCents: 10.5 }],
    ['prix en texte', { priceCents: '100' }],
    ['envoi négatif', { shippingCents: -1 }],
    ['photo en http', { photos: ['http://x.test/a.png'] }],
    ['photo javascript', { photos: ['javascript:alert(1)'] }],
    ['photo avec identifiants', { photos: ['https://moi:secret@x.test/a.png'] }],
    ['photo hors des exemples', { photos: ['/samples/../secret.svg'] }],
    ['caractère nul', { title: 'abc\u0000def' }],
    ['catégorie inconnue', { categoryId: '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0099' }],
    ['champ imposé par le client', { status: 'published' }],
  ])('répond 400 : %s', async (_label, change) => {
    const response = await call('POST', '/api/articles', 'seller', { ...validArticle, ...change });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
  });

  it('laisse le contrôle juger une description vide ou une absence de photo', async () => {
    const response = await call('POST', '/api/articles', 'seller', { ...validArticle, description: '', photos: [] });
    expect(response.statusCode).toBe(202);
  });

  it('neutralise une injection SQL', async () => {
    const title = "'); DROP TABLE articles; --";
    const response = await call('POST', '/api/articles', 'seller', { ...validArticle, title });
    expect(response.json()).toMatchObject({ title });
    expect((await call('GET', "/api/articles?category=x'%20OR%201=1")).statusCode).toBe(400);
    expect((await call('GET', '/api/articles')).statusCode).toBe(200);
  });

  it('publie sans exposer le vendeur, et ignore un avis en double', async () => {
    const id = await create();
    const { run } = review(id);
    expect(await run()).toBe('ok');
    expect(await run()).toBe('duplicate');
    const response = await call('GET', `/api/articles/${id}`);
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toMatch(/seller|commission|reference|status/i);
    // Une décision tardive et contraire ne retire pas un article déjà publié.
    await review(id, ['CONTACT_INFO']).run();
    expect((await call('GET', `/api/articles/${id}`)).statusCode).toBe(200);
  });

  it('montre tous les motifs de refus au vendeur seulement', async () => {
    const id = await create('seller-refused');
    await review(id, ['PHOTO_MISSING', 'CONTACT_INFO']).run();
    const mine = await call('GET', '/api/me/articles', 'seller', undefined, 'seller-refused');
    expect(mine.json()).toMatchObject({ items: [{ id, status: 'rejected', reasons: ['PHOTO_MISSING', 'CONTACT_INFO'] }] });
    expect((await call('GET', '/api/me/articles', 'seller', undefined, 'nobody')).json()).toEqual({ items: [] });
  });

  it('refuse un type d’événement inattendu', async () => {
    const event = createEvent('article.price_changed', { articleId: await create(), sellerId: 's', oldPriceCents: 1, newPriceCents: 2, referenceMaxCents: 3 }, 'c');
    await expect(test.handler(event, logger)).rejects.toThrow(/inattendu/);
  });

  it('filtre et pagine les articles publiés', async () => {
    const all = (await call('GET', '/api/articles')).json<{ total: number; pageSize: number }>();
    for (const category of ['photo', '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0002']) {
      expect((await call('GET', `/api/articles?category=${category}`)).json()).toMatchObject({ total: 1, items: [{ title: 'Appareil photo télémétrique' }] });
    }
    expect((await call('GET', '/api/articles?category=inconnue')).json()).toMatchObject({ total: 0, items: [] });
    expect((await call('GET', '/api/articles?category=')).json()).toMatchObject({ total: all.total });
    expect((await call('GET', '/api/articles?page=500')).json()).toMatchObject({ items: [], total: all.total });
    expect((await call('GET', '/api/articles?page=0')).statusCode).toBe(400);
    expect((await call('GET', '/api/articles/pas-un-uuid')).statusCode).toBe(400);
  });

  it('change le prix, prévient les abonnés et émet un événement', async () => {
    const id = await publish('owner');
    for (let i = 0; i < 2; i++) expect((await call('PUT', `/api/articles/${id}/interest`, 'buyer', undefined, 'fan')).statusCode).toBe(200);
    expect((await call('GET', `/api/articles/${id}`, 'buyer', undefined, 'fan')).json()).toMatchObject({ followed: true });
    expect((await call('GET', `/api/articles/${id}`, 'buyer', undefined, 'other')).json()).toMatchObject({ followed: false });

    const change = (priceCents: unknown, sub: string) => call('PATCH', `/api/articles/${id}/price`, 'seller', { priceCents }, sub);
    expect((await change(5000, 'intruder')).statusCode).toBe(403);
    expect((await change(-5, 'owner')).statusCode).toBe(400);
    expect((await change(5000, 'owner')).json()).toMatchObject({ priceCents: 5000, commissionCents: 250 });
    // Même prix : ni notification ni événement de plus.
    expect((await change(5000, 'owner')).statusCode).toBe(200);

    expect((await outbox('article.price_changed', id)).map((event) => event.data)).toEqual([
      { articleId: id, sellerId: 'owner', oldPriceCents: 12_000, newPriceCents: 5000, referenceMaxCents: 50_000 },
    ]);
    const { items } = (await call('GET', '/api/me/notifications', 'buyer', undefined, 'fan')).json<{ items: object[] }>();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ articleId: id, oldPriceCents: 12_000, newPriceCents: 5000 });
    expect((await call('GET', '/api/me/notifications', 'buyer', undefined, 'other')).json()).toEqual({ items: [] });
  });

  it('ne notifie pas le vendeur qui suit son propre article', async () => {
    const id = await publish('both');
    const both = ['buyer', 'seller'];
    expect((await call('PUT', `/api/articles/${id}/interest`, both, undefined, 'both')).statusCode).toBe(200);
    expect((await call('PATCH', `/api/articles/${id}/price`, both, { priceCents: 100 }, 'both')).statusCode).toBe(200);
    expect((await call('GET', '/api/me/notifications', both, undefined, 'both')).json()).toEqual({ items: [] });
  });

  it('refuse prix et suivi sur un article non publié ou absent', async () => {
    const id = await create('owner');
    const price = { priceCents: 100 };
    expect((await call('PATCH', `/api/articles/${id}/price`, 'seller', price, 'owner')).statusCode).toBe(409);
    expect((await call('PATCH', `/api/articles/${id}/price`, 'seller', price, 'intruder')).statusCode).toBe(404);
    expect((await call('PUT', `/api/articles/${id}/interest`, 'buyer')).statusCode).toBe(404);
    const missing = '7a1f0c52-0d1e-4a55-9a0e-1c1b6a3e0099';
    expect((await call('PATCH', `/api/articles/${missing}/price`, 'seller', price)).statusCode).toBe(404);
    expect((await call('PUT', `/api/articles/${missing}/interest`, 'buyer')).statusCode).toBe(404);
  });

  it('crée une catégorie une seule fois, sans publier son plafond', async () => {
    const body = { name: 'Montres à gousset', referenceMaxCents: 90_000 };
    const created = await call('POST', '/api/admin/categories', 'admin', body);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ slug: 'montres-a-gousset', referenceMaxCents: 90_000 });
    expect((await call('POST', '/api/admin/categories', 'admin', { ...body, name: 'montres a gousset' })).statusCode).toBe(409);
    expect((await call('POST', '/api/admin/categories', 'admin', { ...body, name: '!!' })).statusCode).toBe(400);
    const list = await call('GET', '/api/categories');
    expect(list.body).toContain('Montres à gousset');
    expect(list.body).not.toContain('referenceMaxCents');
  });
});
