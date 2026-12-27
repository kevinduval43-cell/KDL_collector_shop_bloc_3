import {
  claimEvent,
  createEvent,
  QUEUES,
  writeOutbox,
  type Database,
  type EventHandler,
  type EventOf,
  type Metrics,
  type Queryable,
  type ServiceDefinition,
} from '@collector/shared';
import { Counter } from 'prom-client';
import { migrations } from './migrations.js';
import { reviewArticle, reviewPriceChange, type AlertCode } from './rules.js';

const MAX_ALERTS = 200;

interface AlertInput {
  code: AlertCode;
  articleId: string;
  sellerId: string;
  oldPriceCents: number | null;
  priceCents: number;
  referenceMaxCents: number;
}

async function insertAlert(tx: Queryable, alert: AlertInput): Promise<void> {
  await tx.query(
    `INSERT INTO alerts (code, article_id, seller_id, old_price_cents, price_cents, reference_max_cents)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [alert.code, alert.articleId, alert.sellerId, alert.oldPriceCents, alert.priceCents, alert.referenceMaxCents],
  );
}

export async function listAlerts(db: Queryable) {
  const { rows } = await db.query(
    `SELECT a.id, a.code, a.article_id AS "articleId", r.title AS "articleTitle",
            a.seller_id AS "sellerId", a.old_price_cents AS "oldPriceCents",
            a.price_cents AS "priceCents", a.reference_max_cents AS "referenceMaxCents",
            a.created_at AS "createdAt"
     FROM alerts a LEFT JOIN reviews r ON r.article_id = a.article_id
     ORDER BY a.created_at DESC, a.id LIMIT ${MAX_ALERTS}`,
  );
  return rows;
}

export function createControlMetrics(metrics: Metrics) {
  const registers = [metrics.registry];
  return {
    reviewed: new Counter({
      name: 'articles_reviewed_total',
      help: 'Articles contrôlés, par décision',
      labelNames: ['decision'] as const,
      registers,
    }),
    alerts: new Counter({
      name: 'fraud_alerts_total',
      help: 'Alertes de fraude créées, par code',
      labelNames: ['code'] as const,
      registers,
    }),
  };
}

/** Décision, alertes et réponse au catalogue sont validées ensemble, une seule fois par événement. */
export function createControlHandler(
  db: Database,
  counters: ReturnType<typeof createControlMetrics>,
): EventHandler {
  const review = async (event: EventOf<'article.submitted'>): Promise<boolean> => {
    const { data } = event;
    const reasons = reviewArticle(data);
    const decision = reasons.length === 0 ? 'approved' : 'rejected';
    const suspicious = reasons.includes('PRICE_SUSPICIOUS');
    const done = await db.transaction(async (tx) => {
      if (!(await claimEvent(tx, event.eventId))) return false;
      await tx.query(
        `INSERT INTO reviews (article_id, title, decision, reasons) VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (article_id) DO UPDATE
         SET title = $2, decision = $3, reasons = $4::jsonb, reviewed_at = now()`,
        [data.articleId, data.title, decision, JSON.stringify(reasons)],
      );
      if (suspicious) await insertAlert(tx, { ...data, code: 'PRICE_SUSPICIOUS', oldPriceCents: null });
      await writeOutbox(
        tx,
        createEvent('article.reviewed', { articleId: data.articleId, decision, reasons }, event.correlationId),
      );
      return true;
    });
    if (done) {
      counters.reviewed.inc({ decision });
      if (suspicious) counters.alerts.inc({ code: 'PRICE_SUSPICIOUS' });
    }
    return done;
  };

  const watchPrice = async (event: EventOf<'article.price_changed'>): Promise<boolean> => {
    const { data } = event;
    const alerts = reviewPriceChange(data);
    const done = await db.transaction(async (tx) => {
      if (!(await claimEvent(tx, event.eventId))) return false;
      for (const code of alerts) await insertAlert(tx, { ...data, code, priceCents: data.newPriceCents });
      return true;
    });
    if (done) for (const code of alerts) counters.alerts.inc({ code });
    return done;
  };

  return async (event) => {
    if (event.type === 'article.submitted') return (await review(event)) ? 'ok' : 'duplicate';
    if (event.type === 'article.price_changed') return (await watchPrice(event)) ? 'ok' : 'duplicate';
    throw new Error(`Type d'événement inattendu : ${event.type}`);
  };
}

export const controlService: ServiceDefinition = {
  name: 'control',
  migrations,
  setup: ({ db, guards, metrics }) => ({
    queue: QUEUES.controlArticles.name,
    handler: createControlHandler(db, createControlMetrics(metrics)),
    routes: (app) => {
      app.get('/api/control/alerts', { onRequest: guards.require('admin') }, async () => ({
        items: await listAlerts(db),
      }));
    },
  }),
};
