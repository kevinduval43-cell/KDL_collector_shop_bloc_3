import pg from 'pg';
import { UnavailableError } from './errors.js';
import type { Logger } from './logger.js';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Database extends Queryable {
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Codes signalant une base injoignable ou saturée, et non une requête fautive. */
const UNAVAILABLE_CODES = /^(ECONN\w+|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|08\w{3}|57P0\d|53300)$/;

export function toDatabaseError(error: unknown): unknown {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  const lost = /connection terminated|timeout exceeded when trying to connect/i.test(message ?? '');
  return lost || UNAVAILABLE_CODES.test(code ?? '') ? new UnavailableError(undefined, { cause: error }) : error;
}

export class PgDatabase implements Database {
  private readonly pool: pg.Pool;

  constructor(connectionString: string, max: number, logger: Logger) {
    this.pool = new pg.Pool({
      connectionString,
      max,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10_000,
      idle_in_transaction_session_timeout: 30_000,
    });
    // Sans cet écouteur, une coupure de la base arrêterait le processus.
    this.pool.on('error', (error) => logger.warn({ err: error }, 'connexion PostgreSQL perdue'));
  }

  async query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
    try {
      const result = await this.pool.query(sql, params);
      return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
    } catch (error) {
      throw toDatabaseError(error);
    }
  }

  async transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect().catch((error: unknown) => {
      throw toDatabaseError(error);
    });
    let broken = false;
    const onError = () => {
      broken = true;
    };
    client.on('error', onError);
    try {
      await client.query('BEGIN');
      const value = await work({
        query: async <R>(sql: string, params?: unknown[]) => {
          const result = await client.query(sql, params);
          return { rows: result.rows as R[], rowCount: result.rowCount ?? 0 };
        },
      });
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(onError);
      throw toDatabaseError(error);
    } finally {
      client.off('error', onError);
      client.release(broken);
    }
  }

  close(): Promise<void> {
    return this.pool.end();
  }
}

export interface Migration {
  id: string;
  statements: string[];
}

const MIGRATION_LOCK = 727_001;

/** Tables communes : outbox et événements déjà traités. */
export const MESSAGING_MIGRATION: Migration = {
  id: '000_messaging',
  statements: [
    `CREATE TABLE outbox (
      id bigserial PRIMARY KEY,
      event jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      published_at timestamptz
    )`,
    'CREATE INDEX outbox_pending ON outbox (id) WHERE published_at IS NULL',
    `CREATE TABLE processed_events (
      event_id uuid PRIMARY KEY,
      processed_at timestamptz NOT NULL DEFAULT now()
    )`,
  ],
};

/** Un seul réplica migre à la fois ; les autres attendent puis ne trouvent rien à faire. */
export async function runMigrations(db: Database, migrations: Migration[]): Promise<string[]> {
  return db.transaction(async (tx) => {
    await tx.query('SET LOCAL statement_timeout = 0');
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await tx.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const done = await tx.query<{ id: string }>('SELECT id FROM schema_migrations');
    const known = new Set(done.rows.map((row) => row.id));
    const pending = migrations.filter((migration) => !known.has(migration.id));
    for (const migration of pending) {
      for (const statement of migration.statements) await tx.query(statement);
      await tx.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
    }
    return pending.map((migration) => migration.id);
  });
}
