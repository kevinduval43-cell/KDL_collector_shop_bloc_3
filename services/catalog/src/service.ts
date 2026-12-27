import {
  currentUser,
  parseInput,
  QUEUES,
  type EventHandler,
  type Guards,
  type Metrics,
  type ServiceDefinition,
} from '@collector/shared';
import type { FastifyInstance } from 'fastify';
import { Counter } from 'prom-client';
import { migrations } from './migrations.js';
import { createRepository, type Repository } from './repository.js';
import { articleInput, categoryInput, idParams, listQuery, priceInput } from './schemas.js';

export function createCatalogMetrics(metrics: Metrics) {
  const registers = [metrics.registry];
  return {
    submitted: new Counter({
      name: 'articles_submitted_total',
      help: 'Articles soumis par les vendeurs',
      registers,
    }),
    decided: new Counter({
      name: 'articles_decided_total',
      help: 'Décisions de contrôle appliquées au catalogue',
      labelNames: ['decision'] as const,
      registers,
    }),
    priceChanges: new Counter({
      name: 'article_price_changes_total',
      help: 'Demandes de changement de prix acceptées',
      registers,
    }),
  };
}

type Counters = ReturnType<typeof createCatalogMetrics>;

export function createCatalogHandler(repository: Repository, counters: Counters): EventHandler {
  return async (event) => {
    if (event.type !== 'article.reviewed') throw new Error(`Type d'événement inattendu : ${event.type}`);
    if (!(await repository.applyReview(event))) return 'duplicate';
    counters.decided.inc({ decision: event.data.decision });
    return 'ok';
  };
}

export function catalogRoutes(repository: Repository, guards: Guards, counters: Counters) {
  const as = (role?: 'buyer' | 'seller' | 'admin') => ({ onRequest: guards.require(role) });
  return (app: FastifyInstance): void => {
    app.get('/api/categories', async () => ({ items: await repository.listCategories() }));

    app.post('/api/admin/categories', as('admin'), async (request, reply) => {
      const category = await repository.createCategory(parseInput(categoryInput, request.body));
      return reply.code(201).send(category);
    });

    app.get('/api/articles', (request) => repository.listPublished(parseInput(listQuery, request.query)));

    app.get('/api/articles/:id', { onRequest: guards.optional }, (request) =>
      repository.getArticle(parseInput(idParams, request.params).id, request.user),
    );

    app.post('/api/articles', as('seller'), async (request, reply) => {
      const input = parseInput(articleInput, request.body);
      const article = await repository.submit(input, currentUser(request).id, request.id);
      counters.submitted.inc();
      return reply.code(202).header('location', `/api/articles/${article.id}`).send(article);
    });

    app.patch('/api/articles/:id/price', as('seller'), async (request) => {
      const { id } = parseInput(idParams, request.params);
      const { priceCents } = parseInput(priceInput, request.body);
      const article = await repository.changePrice(id, priceCents, currentUser(request).id, request.id);
      counters.priceChanges.inc();
      return article;
    });

    app.put('/api/articles/:id/interest', as('buyer'), (request) =>
      repository.follow(parseInput(idParams, request.params).id, currentUser(request).id),
    );

    app.get('/api/me/articles', as('seller'), async (request) => ({
      items: await repository.listOwn(currentUser(request).id),
    }));

    app.get('/api/me/notifications', as(), async (request) => ({
      items: await repository.listNotifications(currentUser(request).id),
    }));
  };
}

export const catalogService: ServiceDefinition = {
  name: 'catalog',
  migrations,
  setup: ({ db, guards, metrics }) => {
    const repository = createRepository(db);
    const counters = createCatalogMetrics(metrics);
    return {
      queue: QUEUES.catalogReviews.name,
      handler: createCatalogHandler(repository, counters),
      routes: catalogRoutes(repository, guards, counters),
    };
  },
};
