import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLogger,
  createMetrics,
  eventSchema,
  OutboxRelay,
  routeFailure,
  runMigrations,
  toDatabaseError,
  UnavailableError,
  writeOutbox,
  type Database,
  type DomainEvent,
} from '@collector/shared';
import { submittedEvent } from '../support/fixtures.js';
import { createTestDatabase } from '../support/pglite.js';

describe('relais de l’outbox', () => {
  let db: Database;
  const published: DomainEvent[] = [];
  const publisher = {
    connected: true,
    publish: vi.fn(async (event: DomainEvent) => void published.push(event)),
  };
  const metrics = createMetrics('test');
  const relay = () => new OutboxRelay(db, publisher, createLogger('test', 'silent'), metrics, 10);
  const pending = async () => (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM outbox WHERE published_at IS NULL')).rows[0]?.n;

  beforeEach(async () => {
    db = await createTestDatabase([]);
    published.length = 0;
    publisher.connected = true;
  });
  afterEach(() => db.close());

  it('envoie chaque événement une fois, dans l’ordre', async () => {
    const events = [submittedEvent(), submittedEvent()];
    for (const event of events) await writeOutbox(db, event);
    expect(await relay().flush()).toBe(2);
    expect(await relay().flush()).toBe(0);
    expect(published).toEqual(events);
  });

  it('garde seulement l’événement refusé par le broker', async () => {
    const [lost, sent] = [submittedEvent(), submittedEvent()];
    await writeOutbox(db, lost);
    await writeOutbox(db, sent);
    publisher.publish.mockRejectedValueOnce(new UnavailableError());
    expect(await relay().flush()).toBe(1);
    expect(await pending()).toBe(1);
    await relay().flush();
    expect(published).toEqual([sent, lost]);
  });

  it('attend le retour du broker puis envoie seul', async () => {
    publisher.connected = false;
    await writeOutbox(db, submittedEvent());
    const running = relay();
    running.start();
    await vi.waitFor(async () => expect(await metrics.registry.metrics()).toMatch(/outbox_pending_events\{service="test"\} 1/));
    expect(published).toHaveLength(0);
    publisher.connected = true;
    await vi.waitFor(async () => expect(await pending()).toBe(0));
    await running.stop();
    expect(published).toHaveLength(1);
  });

  it('n’enregistre rien si la transaction métier échoue', async () => {
    const failing = db.transaction(async (tx) => {
      await writeOutbox(tx, submittedEvent());
      throw new Error('échec métier');
    });
    await expect(failing).rejects.toThrow('échec métier');
    expect(await pending()).toBe(0);
  });

  it('annule une migration fautive en entier', async () => {
    const bad = { id: '900_bad', statements: ['CREATE TABLE half (id int)', 'SELECT * FROM absent'] };
    await expect(runMigrations(db, [bad])).rejects.toThrow();
    await expect(db.query('SELECT * FROM half')).rejects.toThrow();
    expect(await runMigrations(db, [{ id: '900_bad', statements: ['CREATE TABLE half (id int)'] }])).toEqual(['900_bad']);
  });
});

it('écarte un message au troisième échec, jamais pour une dépendance en panne', () => {
  const bug = new Error('bug');
  expect([0, 1, 2].map((attempts) => routeFailure(bug, attempts))).toEqual([
    { target: 'retry', attempts: 1 },
    { target: 'retry', attempts: 2 },
    { target: 'dead_letter', attempts: 3 },
  ]);
  expect(routeFailure(new UnavailableError(), 2)).toEqual({ target: 'retry', attempts: 2 });
});

it('distingue une base injoignable d’une requête fautive', () => {
  for (const code of ['ECONNREFUSED', '57P01', '08006', '53300']) expect(toDatabaseError({ code })).toBeInstanceOf(UnavailableError);
  expect(toDatabaseError(new Error('Connection terminated unexpectedly'))).toBeInstanceOf(UnavailableError);
  const syntax = Object.assign(new Error('syntax'), { code: '42601' });
  expect(toDatabaseError(syntax)).toBe(syntax);
});

it('valide le contrat des événements', () => {
  const event = submittedEvent();
  expect(eventSchema.parse(JSON.parse(JSON.stringify(event)))).toEqual(event);
  expect(eventSchema.safeParse({ ...event, type: 'article.deleted' }).success).toBe(false);
  expect(eventSchema.safeParse({ ...event, eventId: 'x' }).success).toBe(false);
});
