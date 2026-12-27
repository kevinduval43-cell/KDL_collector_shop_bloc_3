import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEvent, createLogger, type DomainEvent } from '@collector/shared';
import { controlService } from '../../services/control/src/service.js';
import { createTestApp, type TestApp } from '../support/app.js';
import { submittedEvent } from '../support/fixtures.js';

const logger = createLogger('test', 'silent');

describe('service de contrôle', () => {
  let test: TestApp;
  beforeAll(async () => {
    test = await createTestApp(controlService);
  });
  afterAll(() => test.close());

  const decisions = async (articleId: string) =>
    (await test.db.query<{ event: DomainEvent }>("SELECT event FROM outbox WHERE event->'data'->>'articleId' = $1", [articleId])).rows.map(({ event }) => event);
  const alertsFor = async (articleId: string) => {
    const response = await test.app.inject({ url: '/api/control/alerts', headers: await test.headers('admin') });
    return response.json<{ items: { articleId: string; code: string }[] }>().items.filter((item) => item.articleId === articleId);
  };

  it('approuve un article et répond au catalogue avec le même identifiant de corrélation', async () => {
    const event = submittedEvent();
    expect(await test.handler(event, logger)).toBe('ok');
    expect(await decisions(event.data.articleId)).toMatchObject([
      { type: 'article.reviewed', correlationId: 'correlation-test', data: { decision: 'approved', reasons: [] } },
    ]);
    expect(await alertsFor(event.data.articleId)).toEqual([]);
  });

  it('refuse et alerte une seule fois, même si l’événement revient', async () => {
    const event = submittedEvent({ priceCents: 50_001 });
    expect(await test.handler(event, logger)).toBe('ok');
    expect(await test.handler(event, logger)).toBe('duplicate');
    expect(await decisions(event.data.articleId)).toHaveLength(1);
    expect(await alertsFor(event.data.articleId)).toMatchObject([{ code: 'PRICE_SUSPICIOUS', priceCents: 50_001, articleTitle: event.data.title }]);
    const metrics = await test.metrics.registry.metrics();
    expect(metrics).toMatch(/articles_reviewed_total\{decision="rejected",service="test"\} 1/);
    expect(metrics).toMatch(/fraud_alerts_total\{code="PRICE_SUSPICIOUS",service="test"\} 1/);
  });

  it('alerte sur une variation de plus de 50 %, pas sur une variation modérée', async () => {
    const change = (newPriceCents: number) =>
      createEvent('article.price_changed', { articleId: randomUUID(), sellerId: 's', oldPriceCents: 1000, newPriceCents, referenceMaxCents: 50_000 }, 'c-1');
    const [jump, small] = [change(1600), change(1400)];
    expect(await test.handler(jump, logger)).toBe('ok');
    expect(await test.handler(jump, logger)).toBe('duplicate');
    await test.handler(small, logger);
    expect(await alertsFor(jump.data.articleId)).toMatchObject([{ code: 'PRICE_JUMP', oldPriceCents: 1000, priceCents: 1600 }]);
    expect(await alertsFor(small.data.articleId)).toEqual([]);
  });

  it('refuse un type d’événement inattendu', async () => {
    const event = createEvent('article.reviewed', { articleId: randomUUID(), decision: 'approved', reasons: [] }, 'c-1');
    await expect(test.handler(event, logger)).rejects.toThrow(/inattendu/);
  });

  it('réserve les alertes à l’administrateur', async () => {
    expect((await test.app.inject('/api/control/alerts')).statusCode).toBe(401);
    for (const role of ['seller', 'buyer']) {
      expect((await test.app.inject({ url: '/api/control/alerts', headers: await test.headers(role) })).statusCode).toBe(403);
    }
  });
});
