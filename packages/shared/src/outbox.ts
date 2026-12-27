import type { Database, Queryable } from './db.js';
import type { DomainEvent } from './events.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';

const BATCH_SIZE = 50;
const PURGE_EVERY_MS = 3_600_000;

/** À appeler dans la transaction qui écrit la donnée métier. */
export async function writeOutbox(tx: Queryable, event: DomainEvent): Promise<void> {
  await tx.query('INSERT INTO outbox (event) VALUES ($1::jsonb)', [JSON.stringify(event)]);
}

/**
 * Marque l'événement comme traité, dans la transaction de ses effets.
 * Renvoie false si un autre traitement l'a déjà validé.
 */
export async function claimEvent(tx: Queryable, eventId: string): Promise<boolean> {
  const result = await tx.query(
    'INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id',
    [eventId],
  );
  return result.rows.length === 1;
}

export interface EventPublisher {
  readonly connected: boolean;
  publish(event: DomainEvent): Promise<void>;
}

/**
 * Envoie les événements en attente. `FOR UPDATE SKIP LOCKED` répartit les lignes entre réplicas.
 * Un arrêt entre l'envoi et la validation provoque un doublon, ignoré par le consommateur.
 */
export class OutboxRelay {
  private timer: NodeJS.Timeout | undefined;
  private current: Promise<unknown> = Promise.resolve();
  private stopped = true;
  private lastPurge = 0;

  constructor(
    private readonly db: Database,
    private readonly publisher: EventPublisher,
    private readonly logger: Logger,
    private readonly metrics: Metrics,
    private readonly pollMs: number,
  ) {}

  start(): void {
    this.stopped = false;
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.current;
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.current = this.tick().then((full) => this.schedule(full ? 0 : this.pollMs));
    }, delay);
  }

  private async tick(): Promise<boolean> {
    try {
      const sent = this.publisher.connected ? await this.flush() : 0;
      await this.maintain();
      return sent === BATCH_SIZE;
    } catch (error) {
      this.logger.warn({ err: error }, "relais de l'outbox en échec, nouvel essai");
      return false;
    }
  }

  /** Envoie un lot et renvoie le nombre d'événements confirmés. */
  async flush(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string; event: DomainEvent }>(
        `SELECT id, event FROM outbox WHERE published_at IS NULL
         ORDER BY id LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED`,
      );
      if (rows.length === 0) return 0;
      const results = await Promise.allSettled(rows.map((row) => this.publisher.publish(row.event)));
      const confirmed = rows.filter((_, index) => results[index]?.status === 'fulfilled');
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) {
        this.logger.warn(
          { err: failure.reason, failed: rows.length - confirmed.length },
          "envoi refusé, les événements restent dans l'outbox",
        );
      }
      if (confirmed.length > 0) {
        await tx.query('UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])', [
          confirmed.map((row) => row.id),
        ]);
      }
      return confirmed.length;
    });
  }

  private async maintain(): Promise<void> {
    const { rows } = await this.db.query<{ pending: number }>(
      'SELECT count(*)::int AS pending FROM outbox WHERE published_at IS NULL',
    );
    this.metrics.outboxPending.set(rows[0]?.pending ?? 0);
    if (Date.now() - this.lastPurge < PURGE_EVERY_MS) return;
    this.lastPurge = Date.now();
    await this.db.query("DELETE FROM outbox WHERE published_at < now() - interval '7 days'");
    await this.db.query("DELETE FROM processed_events WHERE processed_at < now() - interval '30 days'");
  }
}
