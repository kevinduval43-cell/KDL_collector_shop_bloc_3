import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { createLogger, createMetrics, MESSAGING_MIGRATION, OutboxRelay, PgDatabase, runMigrations, writeOutbox, type DomainEvent } from '@collector/shared';
import { submittedEvent } from '../support/fixtures.js';

const logger = createLogger('test', 'silent');
let db: PgDatabase;

beforeAll(async () => {
  db = new PgDatabase(inject('postgresUrl'), 5, logger);
  await runMigrations(db, [MESSAGING_MIGRATION]);
});
afterAll(() => db.close());

it('un second réplica saute les événements déjà pris, sans attendre ni les renvoyer', async () => {
  const [first, second] = [submittedEvent(), submittedEvent()];
  await writeOutbox(db, first);
  let confirm: () => void = () => undefined;
  let taken: () => void = () => undefined;
  const started = new Promise<void>((resolve) => (taken = resolve));
  const slow = {
    connected: true,
    publish: () => {
      taken();
      return new Promise<void>((resolve) => (confirm = resolve));
    },
  };
  const sent: DomainEvent[] = [];
  const fast = { connected: true, publish: async (event: DomainEvent) => void sent.push(event) };
  const relay = (publisher: typeof slow | typeof fast) => new OutboxRelay(db, publisher, logger, createMetrics('test'), 50);

  const holding = relay(slow).flush();
  await started;
  await writeOutbox(db, second);
  const blocked = new Promise<string>((resolve) => setTimeout(() => resolve('bloqué'), 3000));
  const result = await Promise.race([relay(fast).flush(), blocked]);
  confirm();
  expect(await holding).toBe(1);
  expect(result).toBe(1);
  expect(sent.map((event) => event.eventId)).toEqual([second.eventId]);
});
