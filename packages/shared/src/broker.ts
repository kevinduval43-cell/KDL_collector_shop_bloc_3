import amqp, { type ChannelModel, type ConfirmChannel, type ConsumeMessage, type Options } from 'amqplib';
import { UnavailableError } from './errors.js';
import { eventSchema, type DomainEvent, type EventType } from './events.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';

export const EXCHANGE = 'collector.events';
export const MAX_ATTEMPTS = 3;
const ATTEMPTS_HEADER = 'x-attempts';
const CONFIRM_TIMEOUT_MS = 5000;
const PREFETCH = 10;

/**
 * Topologie complète, déclarée par chaque service : un événement n'est donc jamais perdu
 * parce que son consommateur n'a pas encore démarré une première fois.
 */
export const QUEUES = {
  controlArticles: { name: 'control.articles', events: ['article.submitted', 'article.price_changed'] },
  catalogReviews: { name: 'catalog.reviews', events: ['article.reviewed'] },
} as const satisfies Record<string, { name: string; events: EventType[] }>;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]['name'];
export const retryQueue = (queue: string) => `${queue}.retry`;
export const deadLetterQueue = (queue: string) => `${queue}.dlq`;

export type HandlerResult = 'ok' | 'duplicate';
export type EventHandler = (event: DomainEvent, logger: Logger) => Promise<HandlerResult>;

export type FailureRoute = { target: 'retry' | 'dead_letter'; attempts: number };

/** Une dépendance en panne ne consomme pas d'essai : le message attend son retour. */
export function routeFailure(error: unknown, previousAttempts: number): FailureRoute {
  if (error instanceof UnavailableError) return { target: 'retry', attempts: previousAttempts };
  const attempts = previousAttempts + 1;
  return { target: attempts >= MAX_ATTEMPTS ? 'dead_letter' : 'retry', attempts };
}

export interface BrokerOptions {
  url: string;
  retryDelayMs: number;
  logger: Logger;
  metrics: Metrics;
}

export class Broker {
  private connection: ChannelModel | undefined;
  private channel: ConfirmChannel | undefined;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private closing = false;
  private readonly handlers = new Map<QueueName, EventHandler>();
  private readonly consumerTags: string[] = [];
  private readonly inFlight = new Set<Promise<void>>();
  private readonly unroutable = new Set<string>();

  constructor(private readonly options: BrokerOptions) {}

  get connected(): boolean {
    return this.channel !== undefined;
  }

  /** À appeler avant `start` ; l'abonnement est rétabli à chaque reconnexion. */
  subscribe(queue: QueueName, handler: EventHandler): void {
    this.handlers.set(queue, handler);
  }

  async start(): Promise<void> {
    if (this.closing) return;
    try {
      await this.connect();
      this.options.logger.info('connecté à RabbitMQ');
    } catch (error) {
      this.options.logger.warn({ err: error }, 'RabbitMQ injoignable, nouvel essai');
      this.reconnect();
    }
  }

  async publish(event: DomainEvent): Promise<void> {
    await this.send(EXCHANGE, event.type, Buffer.from(JSON.stringify(event)), {
      messageId: event.eventId,
      correlationId: event.correlationId,
      type: event.type,
    });
    this.options.metrics.eventsPublished.inc({ type: event.type });
  }

  /** Termine les messages en cours avant de fermer : aucun travail n'est interrompu. */
  async close(): Promise<void> {
    this.closing = true;
    clearTimeout(this.reconnectTimer);
    const { channel, connection } = this;
    try {
      if (channel) await Promise.all(this.consumerTags.map((tag) => channel.cancel(tag)));
      await Promise.allSettled(this.inFlight);
      await connection?.close();
    } catch (error) {
      this.options.logger.debug({ err: error }, 'fermeture de RabbitMQ déjà en cours');
    }
    this.detach();
  }

  private attach(connection: ChannelModel, channel: ConfirmChannel): void {
    this.connection = connection;
    this.channel = channel;
    this.options.metrics.brokerConnected.set(1);
  }

  private detach(): void {
    this.connection = undefined;
    this.channel = undefined;
    this.options.metrics.brokerConnected.set(0);
  }

  private async connect(): Promise<void> {
    const url = new URL(this.options.url);
    if (!url.searchParams.has('heartbeat')) url.searchParams.set('heartbeat', '15');
    const connection = await amqp.connect(url.toString(), { timeout: 5000 });
    let lost = false;
    const onLost = (error?: unknown) => {
      if (lost) return;
      lost = true;
      this.detach();
      this.consumerTags.length = 0;
      connection.close().catch(() => undefined);
      if (this.closing) return;
      this.options.logger.warn({ err: error }, 'connexion RabbitMQ perdue');
      this.reconnect();
    };
    connection.on('error', onLost);
    connection.on('close', onLost);
    try {
      const channel = await connection.createConfirmChannel();
      channel.on('error', onLost);
      channel.on('close', () => onLost());
      channel.on('return', (message) => this.unroutable.add(String(message.properties.messageId)));
      await this.declareTopology(channel);
      await channel.prefetch(PREFETCH);
      this.attach(connection, channel);
      for (const [queue, handler] of this.handlers) {
        const { consumerTag } = await channel.consume(queue, (message) => {
          if (!message) return onLost(new Error('abonnement annulé par le broker'));
          const work = this.handle(channel, queue, handler, message);
          this.inFlight.add(work);
          void work.finally(() => this.inFlight.delete(work));
        });
        this.consumerTags.push(consumerTag);
      }
    } catch (error) {
      if (lost) return;
      lost = true;
      this.detach();
      connection.close().catch(() => undefined);
      throw error;
    }
  }

  private reconnect(): void {
    if (this.closing) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.start(), this.options.retryDelayMs);
  }

  private async declareTopology(channel: ConfirmChannel): Promise<void> {
    await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
    for (const { name, events } of Object.values(QUEUES)) {
      await channel.assertQueue(name, { durable: true });
      await channel.assertQueue(deadLetterQueue(name), { durable: true });
      // À expiration, le message revient dans la file principale par l'échange par défaut.
      await channel.assertQueue(retryQueue(name), {
        durable: true,
        deadLetterExchange: '',
        deadLetterRoutingKey: name,
      });
      for (const event of events) await channel.bindQueue(name, EXCHANGE, event);
    }
  }

  private send(exchange: string, key: string, body: Buffer, options: Options.Publish): Promise<void> {
    const { channel } = this;
    if (!channel) return Promise.reject(new UnavailableError('RabbitMQ est injoignable.'));
    return new Promise((resolve, reject) => {
      const id = String(options.messageId);
      const timer = setTimeout(
        () => reject(new UnavailableError('RabbitMQ ne confirme pas le message.')),
        CONFIRM_TIMEOUT_MS,
      );
      const settle = (error?: unknown) => {
        clearTimeout(timer);
        if (error) return reject(new UnavailableError('Message refusé par RabbitMQ.', { cause: error }));
        // Le broker renvoie un message sans destinataire juste avant de le confirmer.
        if (this.unroutable.delete(id)) return reject(new UnavailableError('Aucune file ne reçoit ce message.'));
        resolve();
      };
      try {
        channel.publish(
          exchange,
          key,
          body,
          { ...options, persistent: true, mandatory: true, contentType: 'application/json' },
          settle,
        );
      } catch (error) {
        settle(error);
      }
    });
  }

  private async handle(
    channel: ConfirmChannel,
    queue: QueueName,
    handler: EventHandler,
    message: ConsumeMessage,
  ): Promise<void> {
    const { metrics } = this.options;
    const logger = this.options.logger.child({
      queue,
      eventId: message.properties.messageId as unknown,
      correlationId: message.properties.correlationId as unknown,
    });
    try {
      try {
        const event = eventSchema.parse(JSON.parse(message.content.toString('utf8')));
        const result = await handler(event, logger);
        metrics.eventsConsumed.inc({ queue, result });
        logger.info({ type: event.type, result }, 'événement traité');
      } catch (error) {
        const route = routeFailure(error, Number(message.properties.headers?.[ATTEMPTS_HEADER] ?? 0));
        await this.divert(queue, message, route);
        metrics.eventsConsumed.inc({ queue, result: route.target });
        logger[route.target === 'retry' ? 'warn' : 'error'](
          { err: error, attempts: route.attempts },
          route.target === 'retry' ? 'échec, nouvel essai programmé' : 'message envoyé en file de rejet',
        );
      }
      channel.ack(message);
    } catch (error) {
      // Canal fermé : RabbitMQ redistribue le message non acquitté.
      logger.warn({ err: error }, 'message rendu à la file');
      try {
        channel.nack(message);
      } catch {
        return;
      }
    }
  }

  private divert(queue: QueueName, message: ConsumeMessage, route: FailureRoute): Promise<void> {
    const target = route.target === 'retry' ? retryQueue(queue) : deadLetterQueue(queue);
    const { messageId, correlationId, type, headers } = message.properties;
    return this.send('', target, message.content, {
      messageId: messageId as string | undefined,
      correlationId: correlationId as string | undefined,
      type: type as string | undefined,
      headers: { ...headers, [ATTEMPTS_HEADER]: route.attempts },
      ...(route.target === 'retry' ? { expiration: this.options.retryDelayMs } : {}),
    });
  }
}
