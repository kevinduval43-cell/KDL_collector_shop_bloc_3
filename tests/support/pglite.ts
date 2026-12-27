import { PGlite, type Transaction } from '@electric-sql/pglite';
import { MESSAGING_MIGRATION, runMigrations, type Database, type Migration, type Queryable } from '@collector/shared';

const adapt = (source: PGlite | Transaction): Queryable => ({
  query: async <T>(sql: string, params?: unknown[]) => {
    const result = await source.query<T>(sql, params);
    return { rows: result.rows, rowCount: result.affectedRows ?? 0 };
  },
});

/** PostgreSQL en mémoire : les tests unitaires exécutent le vrai SQL, sans conteneur. */
export async function createTestDatabase(migrations: Migration[]): Promise<Database> {
  const pglite = await PGlite.create();
  const db: Database = {
    ...adapt(pglite),
    transaction: (work) => pglite.transaction((tx) => work(adapt(tx))),
    close: () => pglite.close(),
  };
  await runMigrations(db, [MESSAGING_MIGRATION, ...migrations]);
  return db;
}
