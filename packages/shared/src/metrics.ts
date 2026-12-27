import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

/** Un registre par instance de service : aucun état global. */
export function createMetrics(service: string) {
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });
  const registers = [registry];
  return {
    registry,
    httpDuration: new Histogram({
      name: 'http_request_duration_seconds',
      help: 'Durée des requêtes HTTP en secondes',
      labelNames: ['method', 'route', 'status_code'] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2.5, 5],
      registers,
    }),
    eventsPublished: new Counter({
      name: 'events_published_total',
      help: 'Événements confirmés par le broker',
      labelNames: ['type'] as const,
      registers,
    }),
    eventsConsumed: new Counter({
      name: 'events_consumed_total',
      help: 'Messages traités, par résultat (ok, duplicate, retry, dead_letter)',
      labelNames: ['queue', 'result'] as const,
      registers,
    }),
    brokerConnected: new Gauge({
      name: 'rabbitmq_connected',
      help: 'Connexion à RabbitMQ : 1 établie, 0 coupée',
      registers,
    }),
    outboxPending: new Gauge({
      name: 'outbox_pending_events',
      help: "Événements en attente d'envoi au broker",
      registers,
    }),
  };
}

export type Metrics = ReturnType<typeof createMetrics>;
