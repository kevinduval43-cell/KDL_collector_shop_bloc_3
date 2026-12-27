import {
  AppError,
  claimEvent,
  commissionCents,
  createEvent,
  writeOutbox,
  type Database,
  type EventOf,
  type Queryable,
  type ReasonCode,
  type User,
} from '@collector/shared';
import { slugify, type ArticleInput, type CategoryInput, type ListQuery } from './schemas.js';

export const PAGE_SIZE = 12;
const MAX_PERSONAL_ROWS = 100;

type Status = 'pending' | 'published' | 'rejected';

interface ArticleRow {
  id: string;
  sellerId: string;
  title: string;
  description: string;
  priceCents: number;
  shippingCents: number;
  photos: string[];
  status: Status;
  reasons: ReasonCode[];
  createdAt: Date;
  publishedAt: Date | null;
  categoryId: string;
  categorySlug: string;
  categoryName: string;
  referenceMaxCents: number;
}

const SELECT_ARTICLE = `
  SELECT a.id, a.seller_id AS "sellerId", a.title, a.description, a.price_cents AS "priceCents",
         a.shipping_cents AS "shippingCents", a.photos, a.status, a.reasons,
         a.created_at AS "createdAt", a.published_at AS "publishedAt",
         c.id AS "categoryId", c.slug AS "categorySlug", c.name AS "categoryName",
         c.reference_max_cents AS "referenceMaxCents"
  FROM articles a JOIN categories c ON c.id = a.category_id`;

/** Vue publique : ni identité du vendeur, ni plafond de contrôle. */
function toPublic(row: ArticleRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    categoryId: row.categoryId,
    category: { id: row.categoryId, slug: row.categorySlug, name: row.categoryName },
    priceCents: row.priceCents,
    shippingCents: row.shippingCents,
    photos: row.photos,
    publishedAt: row.publishedAt,
  };
}

function toOwner(row: ArticleRow) {
  return {
    ...toPublic(row),
    status: row.status,
    reasons: row.reasons,
    commissionCents: commissionCents(row.priceCents),
    createdAt: row.createdAt,
  };
}

const notFound = () => new AppError(404, 'NOT_FOUND', 'Article introuvable.');

export function createRepository(db: Database) {
  async function findArticle(source: Queryable, id: string, lock = false): Promise<ArticleRow | undefined> {
    const { rows } = await source.query<ArticleRow>(
      `${SELECT_ARTICLE} WHERE a.id = $1 ${lock ? 'FOR UPDATE OF a' : ''}`,
      [id],
    );
    return rows[0];
  }

  return {
    async listCategories() {
      const { rows } = await db.query('SELECT id, slug, name FROM categories ORDER BY name');
      return rows;
    },

    async createCategory({ name, referenceMaxCents }: CategoryInput) {
      const { rows } = await db.query(
        `INSERT INTO categories (slug, name, reference_max_cents) VALUES ($1, $2, $3)
         ON CONFLICT (slug) DO NOTHING
         RETURNING id, slug, name, reference_max_cents AS "referenceMaxCents"`,
        [slugify(name), name, referenceMaxCents],
      );
      if (!rows[0]) throw new AppError(409, 'CATEGORY_EXISTS', 'Cette catégorie existe déjà.');
      return rows[0];
    },

    async listPublished({ category, page }: ListQuery) {
      const where = `WHERE a.status = 'published' AND ($1::text IS NULL OR c.slug = $1 OR c.id::text = $1)`;
      const filter = category || null;
      const { rows: counts } = await db.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM articles a JOIN categories c ON c.id = a.category_id ${where}`,
        [filter],
      );
      const { rows } = await db.query<ArticleRow>(
        `${SELECT_ARTICLE} ${where} ORDER BY a.published_at DESC, a.id LIMIT $2 OFFSET $3`,
        [filter, PAGE_SIZE, (page - 1) * PAGE_SIZE],
      );
      return { items: rows.map(toPublic), page, pageSize: PAGE_SIZE, total: counts[0]?.total ?? 0 };
    },

    async getArticle(id: string, user: User | null) {
      const row = await findArticle(db, id);
      if (row && user && row.sellerId === user.id) return toOwner(row);
      if (row?.status !== 'published') throw notFound();
      if (!user) return toPublic(row);
      const { rows } = await db.query('SELECT 1 FROM interests WHERE article_id = $1 AND user_id = $2', [
        id,
        user.id,
      ]);
      return { ...toPublic(row), followed: rows.length > 0 };
    },

    async listOwn(sellerId: string) {
      const { rows } = await db.query<ArticleRow>(
        `${SELECT_ARTICLE} WHERE a.seller_id = $1 ORDER BY a.created_at DESC, a.id LIMIT ${MAX_PERSONAL_ROWS}`,
        [sellerId],
      );
      return rows.map(toOwner);
    },

    async submit(input: ArticleInput, sellerId: string, correlationId: string) {
      return db.transaction(async (tx) => {
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO articles (seller_id, category_id, title, description, price_cents, shipping_cents, photos)
           SELECT $1, c.id, $3, $4, $5, $6, $7::jsonb FROM categories c WHERE c.id = $2 RETURNING id`,
          [
            sellerId,
            input.categoryId,
            input.title,
            input.description,
            input.priceCents,
            input.shippingCents,
            JSON.stringify(input.photos),
          ],
        );
        const id = inserted.rows[0]?.id;
        const row = id && (await findArticle(tx, id));
        if (!row) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Requête invalide.', [
            { field: 'categoryId', message: 'catégorie inconnue' },
          ]);
        }
        const { priceCents, title, description, photos, categoryId, referenceMaxCents } = row;
        await writeOutbox(
          tx,
          createEvent(
            'article.submitted',
            { articleId: id, sellerId, title, description, priceCents, photos, categoryId, referenceMaxCents },
            correlationId,
          ),
        );
        return toOwner(row);
      });
    },

    /** Le verrou de ligne met en file deux changements simultanés : chacun voit le bon ancien prix. */
    async changePrice(id: string, newPriceCents: number, sellerId: string, correlationId: string) {
      return db.transaction(async (tx) => {
        const row = await findArticle(tx, id, true);
        if (!row) throw notFound();
        if (row.sellerId !== sellerId) {
          if (row.status !== 'published') throw notFound();
          throw new AppError(403, 'FORBIDDEN', 'Seul le vendeur de cet article peut changer son prix.');
        }
        if (row.status !== 'published') {
          throw new AppError(409, 'ARTICLE_NOT_PUBLISHED', "Le prix ne change que sur un article publié.");
        }
        if (row.priceCents === newPriceCents) return toOwner(row);
        await tx.query('UPDATE articles SET price_cents = $2 WHERE id = $1', [id, newPriceCents]);
        await tx.query(
          `INSERT INTO notifications (user_id, article_id, old_price_cents, new_price_cents)
           SELECT user_id, article_id, $2, $3 FROM interests WHERE article_id = $1 AND user_id <> $4`,
          [id, row.priceCents, newPriceCents, sellerId],
        );
        await writeOutbox(
          tx,
          createEvent(
            'article.price_changed',
            {
              articleId: id,
              sellerId,
              oldPriceCents: row.priceCents,
              newPriceCents,
              referenceMaxCents: row.referenceMaxCents,
            },
            correlationId,
          ),
        );
        return toOwner({ ...row, priceCents: newPriceCents });
      });
    },

    async follow(articleId: string, userId: string) {
      const row = await findArticle(db, articleId);
      if (row?.status !== 'published') throw notFound();
      await db.query('INSERT INTO interests (article_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        articleId,
        userId,
      ]);
      return { articleId, followed: true };
    },

    async listNotifications(userId: string) {
      const { rows } = await db.query(
        `SELECT n.id, n.article_id AS "articleId", a.title AS "articleTitle",
                n.old_price_cents AS "oldPriceCents", n.new_price_cents AS "newPriceCents",
                n.created_at AS "createdAt"
         FROM notifications n JOIN articles a ON a.id = n.article_id
         WHERE n.user_id = $1 ORDER BY n.created_at DESC, n.id LIMIT ${MAX_PERSONAL_ROWS}`,
        [userId],
      );
      return rows;
    },

    /** Applique la décision du contrôle ; renvoie false si l'événement était déjà traité. */
    async applyReview({ eventId, data }: EventOf<'article.reviewed'>): Promise<boolean> {
      return db.transaction(async (tx) => {
        if (!(await claimEvent(tx, eventId))) return false;
        await tx.query(
          `UPDATE articles SET status = $2, reasons = $3::jsonb,
             published_at = CASE WHEN $2 = 'published' THEN now() END
           WHERE id = $1 AND status = 'pending'`,
          [
            data.articleId,
            data.decision === 'approved' ? 'published' : 'rejected',
            JSON.stringify(data.reasons),
          ],
        );
        return true;
      });
    },
  };
}

export type Repository = ReturnType<typeof createRepository>;
