import type { Migration } from '@collector/shared';
import { seedStatements } from './seed.js';

export const migrations: Migration[] = [
  {
    id: '001_catalog',
    statements: [
      `CREATE TABLE categories (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        slug text NOT NULL UNIQUE,
        name text NOT NULL,
        reference_max_cents integer NOT NULL CHECK (reference_max_cents > 0)
      )`,
      `CREATE TABLE articles (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        seller_id text NOT NULL,
        category_id uuid NOT NULL REFERENCES categories (id),
        title text NOT NULL,
        description text NOT NULL,
        price_cents integer NOT NULL CHECK (price_cents > 0),
        shipping_cents integer NOT NULL CHECK (shipping_cents >= 0),
        photos jsonb NOT NULL,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
        reasons jsonb NOT NULL DEFAULT '[]',
        created_at timestamptz NOT NULL DEFAULT now(),
        published_at timestamptz
      )`,
      "CREATE INDEX articles_published ON articles (published_at DESC, id) WHERE status = 'published'",
      "CREATE INDEX articles_category ON articles (category_id, published_at DESC) WHERE status = 'published'",
      'CREATE INDEX articles_seller ON articles (seller_id, created_at DESC)',
      `CREATE TABLE interests (
        article_id uuid NOT NULL REFERENCES articles (id),
        user_id text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (article_id, user_id)
      )`,
      `CREATE TABLE notifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id text NOT NULL,
        article_id uuid NOT NULL REFERENCES articles (id),
        old_price_cents integer NOT NULL,
        new_price_cents integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      'CREATE INDEX notifications_user ON notifications (user_id, created_at DESC)',
    ],
  },
  { id: '002_seed', statements: seedStatements() },
];
