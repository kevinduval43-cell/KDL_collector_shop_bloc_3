import type { Migration } from '@collector/shared';

export const migrations: Migration[] = [
  {
    id: '001_control',
    statements: [
      `CREATE TABLE reviews (
        article_id uuid PRIMARY KEY,
        title text NOT NULL,
        decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
        reasons jsonb NOT NULL,
        reviewed_at timestamptz NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE alerts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code text NOT NULL,
        article_id uuid NOT NULL,
        seller_id text NOT NULL,
        old_price_cents integer,
        price_cents integer NOT NULL,
        reference_max_cents integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      'CREATE INDEX alerts_recent ON alerts (created_at DESC)',
    ],
  },
];
