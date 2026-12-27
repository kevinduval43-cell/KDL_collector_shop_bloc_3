// Producteur et consommateur de l'expérimentation A. Le producteur va plus vite que le
// consommateur pour qu'une file d'attente existe au moment de la suppression du pod.
const amqp = require('amqplib');
const URL = `amqp://exp:${process.env.PASS}@rabbitmq:5672`;
const TOTAL = Number(process.env.TOTAL || 6000);
const RATE = Number(process.env.RATE || 200); // messages publiés par seconde
const CONSUME_MS = Number(process.env.CONSUME_MS || 100); // PREFETCH 10 en parallèle : environ 100 messages traités par seconde
const PREFETCH = Number(process.env.PREFETCH || 10);
const PERSISTENT = process.env.PERSISTENT === 'true';
const CONFIRM = process.env.CONFIRM === 'true';
const QUEUE = 'exp';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const accepted = new Set(); // ids que le producteur considère comme envoyés
const received = new Map(); // id -> nombre de livraisons
let lastReceive = Date.now();
let reconnects = 0;

async function connect(setup) {
  for (;;) {
    try {
      const conn = await amqp.connect(`${URL}?heartbeat=5`, { timeout: 3000 });
      const state = { alive: true };
      conn.on('error', () => {});
      conn.on('close', () => { state.alive = false; });
      const ch = await setup(conn);
      ch.on('error', () => {});
      ch.on('close', () => { state.alive = false; });
      return { conn, ch, state };
    } catch {
      await sleep(500);
    }
  }
}

async function producer() {
  const setup = async (conn) => {
    const ch = CONFIRM ? await conn.createConfirmChannel() : await conn.createChannel();
    await ch.assertQueue(QUEUE, { durable: true });
    return ch;
  };
  let link = await connect(setup);
  const todo = Array.from({ length: TOTAL }, (_, i) => i);
  const inFlight = new Set();
  while (todo.length || inFlight.size) {
    if (!link.state.alive) {
      reconnects += 1;
      // Avec confirmations, tout message non confirmé est republié (risque de doublon).
      if (CONFIRM) { for (const id of inFlight) todo.unshift(id); }
      inFlight.clear();
      link.conn.close().catch(() => {});
      link = await connect(setup);
    }
    for (const id of todo.splice(0, RATE / 20)) {
      try {
        if (CONFIRM) {
          inFlight.add(id);
          link.ch.sendToQueue(QUEUE, Buffer.from(String(id)), { persistent: PERSISTENT }, (err) => {
            if (!inFlight.delete(id)) return;
            if (err) todo.push(id); else accepted.add(id);
          });
        } else {
          link.ch.sendToQueue(QUEUE, Buffer.from(String(id)), { persistent: PERSISTENT });
          accepted.add(id);
        }
      } catch {
        inFlight.delete(id);
        todo.unshift(id);
        link.state.alive = false;
        break;
      }
    }
    await sleep(50);
  }
  await link.conn.close().catch(() => {});
}

async function consumer() {
  const setup = async (conn) => {
    const ch = await conn.createChannel();
    await ch.assertQueue(QUEUE, { durable: true });
    await ch.prefetch(PREFETCH);
    await ch.consume(QUEUE, async (msg) => {
      if (!msg) return;
      const id = Number(msg.content.toString());
      await sleep(CONSUME_MS);
      received.set(id, (received.get(id) || 0) + 1);
      lastReceive = Date.now();
      try { ch.ack(msg); } catch { /* canal fermé : le message sera relivré */ }
    });
    return ch;
  };
  let link = await connect(setup);
  for (;;) {
    await sleep(200);
    if (!link.state.alive) {
      link.conn.close().catch(() => {});
      link = await connect(setup);
    }
  }
}

(async () => {
  consumer();
  await sleep(2000);
  const start = Date.now();
  console.log('PUBLISH_START');
  await producer();
  lastReceive = Date.now();
  while (Date.now() - lastReceive < 15000) await sleep(500);
  const deliveries = [...received.values()].reduce((a, b) => a + b, 0);
  const lost = [...accepted].filter((id) => !received.has(id)).length;
  console.log('RESULT ' + JSON.stringify({
    persistent: PERSISTENT, confirm: CONFIRM, sent: accepted.size, uniqueReceived: received.size,
    lost, duplicates: deliveries - received.size, producerReconnects: reconnects,
    durationS: Math.round((Date.now() - start) / 1000),
  }));
  process.exit(0);
})();
