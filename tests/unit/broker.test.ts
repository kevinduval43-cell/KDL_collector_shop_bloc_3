import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Broker, createLogger, createMetrics, EXCHANGE, QUEUES, UnavailableError, type EventHandler } from '@collector/shared';
import { submittedEvent } from '../support/fixtures.js';

const QUEUE = QUEUES.controlArticles.name;
type Confirm = (error?: unknown) => void;
type Headers = Record<string, unknown>;

/** Canal simulé : provoque des cas difficiles à obtenir d'un vrai broker. */
class FakeChannel extends EventEmitter {
  confirm: (id: string, done: Confirm) => void = (_id, done) => done(null);
  deliver: ((message: unknown) => void) | undefined;
  assertExchange = vi.fn(async () => undefined);
  assertQueue = vi.fn(async () => undefined);
  bindQueue = vi.fn(async () => undefined);
  prefetch = vi.fn(async () => undefined);
  cancel = vi.fn(async () => undefined);
  ack = vi.fn();
  nack = vi.fn();
  consume = vi.fn(async (_queue: string, deliver: (message: unknown) => void) => {
    this.deliver = deliver;
    return { consumerTag: 'tag' };
  });
  publish = vi.fn((_exchange: string, _key: string, _body: Buffer, options: { messageId: string }, done: Confirm) => {
    this.confirm(options.messageId, done);
    return true;
  });
}

class FakeConnection extends EventEmitter {
  readonly channel = new FakeChannel();
  createConfirmChannel = vi.fn(async () => this.channel);
  close = vi.fn(async () => undefined);
}

const connections: FakeConnection[] = [];
const connect = vi.hoisted(() => vi.fn());
vi.mock('amqplib', () => ({ default: { connect } }));

describe('client RabbitMQ', () => {
  let broker: Broker;
  const metrics = createMetrics('test');
  const handler = vi.fn<EventHandler>();
  const message = (content: string, headers: Headers = {}) => ({
    content: Buffer.from(content),
    properties: { messageId: 'm-1', correlationId: 'c-1', type: 't', headers },
  });

  beforeEach(() => {
    connections.length = 0;
    handler.mockReset().mockResolvedValue('ok');
    connect.mockReset().mockImplementation(async () => {
      const connection = new FakeConnection();
      connections.push(connection);
      return connection;
    });
    broker = new Broker({ url: 'amqp://u:p@mq', retryDelayMs: 5, logger: createLogger('test', 'silent'), metrics });
    broker.subscribe(QUEUE, handler);
  });
  afterEach(async () => {
    vi.useRealTimers();
    await broker.close();
  });

  const started = async () => {
    await broker.start();
    return connections[0]!.channel;
  };

  it('déclare toutes les files, y compris celles de l’autre service', async () => {
    const channel = await started();
    const names = channel.assertQueue.mock.calls.map((call) => (call as unknown[])[0]);
    expect(names.sort()).toEqual(
      Object.values(QUEUES).flatMap(({ name }) => [name, `${name}.dlq`, `${name}.retry`]).sort(),
    );
    expect(connect.mock.calls[0]?.[0]).toContain('heartbeat=15');
  });

  it('publie un message persistant et attend la confirmation', async () => {
    const channel = await started();
    const event = submittedEvent();
    await broker.publish(event);
    expect(channel.publish).toHaveBeenCalledWith(
      EXCHANGE, 'article.submitted', Buffer.from(JSON.stringify(event)),
      expect.objectContaining({ persistent: true, mandatory: true, messageId: event.eventId }), expect.any(Function),
    );
  });

  it('refuse de publier sans connexion', async () => {
    expect(broker.connected).toBe(false);
    await expect(broker.publish(submittedEvent())).rejects.toBeInstanceOf(UnavailableError);
  });

  it('signale un message refusé, sans destinataire, ou un canal qui lève une erreur', async () => {
    const channel = await started();
    channel.confirm = (_id, done) => done(new Error('nack'));
    await expect(broker.publish(submittedEvent())).rejects.toThrow('Message refusé');
    channel.confirm = (messageId, done) => {
      channel.emit('return', { properties: { messageId } });
      done(null);
    };
    await expect(broker.publish(submittedEvent())).rejects.toThrow('Aucune file');
    channel.confirm = () => {
      throw new Error('canal fermé');
    };
    await expect(broker.publish(submittedEvent())).rejects.toBeInstanceOf(UnavailableError);
  });

  it('abandonne si le broker ne confirme jamais', async () => {
    const channel = await started();
    vi.useFakeTimers();
    channel.confirm = () => undefined;
    const result = expect(broker.publish(submittedEvent())).rejects.toThrow('ne confirme pas');
    await vi.advanceTimersByTimeAsync(5000);
    await result;
  });

  it('acquitte seulement après le traitement', async () => {
    const channel = await started();
    let finish: (value: 'ok') => void = () => undefined;
    handler.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    channel.deliver?.(message(JSON.stringify(submittedEvent())));
    await vi.waitFor(() => expect(handler).toHaveBeenCalledOnce());
    expect(channel.ack).not.toHaveBeenCalled();
    finish('ok');
    await vi.waitFor(() => expect(channel.ack).toHaveBeenCalledOnce());
  });

  it.each([
    ['un premier échec', new Error('bug'), {}, `${QUEUE}.retry`, 1],
    ['un troisième échec', new Error('bug'), { 'x-attempts': 2 }, `${QUEUE}.dlq`, 3],
    ['une base en panne', new UnavailableError(), { 'x-attempts': 2 }, `${QUEUE}.retry`, 2],
  ])('après %s, déplace le message puis acquitte', async (_label, error, headers, target, attempts) => {
    const channel = await started();
    handler.mockRejectedValue(error);
    channel.deliver?.(message(JSON.stringify(submittedEvent()), headers));
    await vi.waitFor(() => expect(channel.ack).toHaveBeenCalledOnce());
    expect(channel.publish).toHaveBeenCalledWith(
      '', target, expect.any(Buffer), expect.objectContaining({ headers: { 'x-attempts': attempts } }), expect.any(Function),
    );
  });

  it('rend le message à la file si son déplacement échoue', async () => {
    const channel = await started();
    channel.confirm = (_id, done) => done(new Error('nack'));
    channel.nack.mockImplementationOnce(() => {
      throw new Error('canal fermé');
    });
    for (let i = 1; i <= 2; i++) {
      channel.deliver?.(message('illisible'));
      await vi.waitFor(() => expect(channel.nack).toHaveBeenCalledTimes(i));
    }
    expect(channel.ack).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ['la connexion tombe', (connection: FakeConnection) => connection.emit('close')],
    ['le canal se ferme', (connection: FakeConnection) => connection.channel.emit('close')],
    ['le broker annule l’abonnement', (connection: FakeConnection) => connection.channel.deliver?.(null)],
  ])('se reconnecte et se réabonne quand %s', async (_label, breakIt) => {
    await started();
    const gauge = async () => (await metrics.brokerConnected.get()).values[0]?.value;
    expect(await gauge()).toBe(1);
    // La reconnexion échoue une fois : la coupure reste observable.
    connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    breakIt(connections[0]!);
    expect(broker.connected).toBe(false);
    expect(await gauge()).toBe(0);
    await vi.waitFor(() => expect(broker.connected).toBe(true));
    expect(await gauge()).toBe(1);
    expect(connections).toHaveLength(2);
    expect(connections[1]!.channel.consume).toHaveBeenCalledOnce();
  });

  it('insiste tant que le broker est absent', async () => {
    connect.mockRejectedValueOnce(new Error('ECONNREFUSED')).mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await broker.start();
    expect(broker.connected).toBe(false);
    await vi.waitFor(() => expect(broker.connected).toBe(true));
    expect(connect).toHaveBeenCalledTimes(3);
  });

  it('termine le traitement en cours avant de fermer, et ne se reconnecte plus', async () => {
    const channel = await started();
    let finish: (value: 'ok') => void = () => undefined;
    handler.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    channel.deliver?.(message(JSON.stringify(submittedEvent())));
    const closing = broker.close();
    await vi.waitFor(() => expect(channel.cancel).toHaveBeenCalledWith('tag'));
    expect(connections[0]!.close).not.toHaveBeenCalled();
    finish('ok');
    await closing;
    expect(channel.ack).toHaveBeenCalledOnce();
    connections[0]!.emit('close');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(connect).toHaveBeenCalledOnce();
  });
});
