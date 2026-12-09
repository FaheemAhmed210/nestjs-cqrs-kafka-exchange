/**
 * Runs against a real Kafka broker. Skipped unless KAFKA_BROKERS is set.
 * CI starts a broker as a service container and runs: npm run test:kafka
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import kafkajs from 'kafkajs';
import { startTradeConsumer, type ConsumedEvent } from '../src/consumer/trade-consumer.js';
import { KafkaEventSink } from '../src/messaging/kafka.js';
import { createApp } from './helpers.js';

const brokers = process.env.KAFKA_BROKERS?.split(',').filter(Boolean);

async function waitForKafka(brokerList: string[], timeoutMs = 90_000) {
  const admin = new kafkajs.Kafka({ brokers: brokerList, logLevel: kafkajs.logLevel.NOTHING, retry: { retries: 0 } }).admin();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await admin.connect();
      await admin.listTopics();
      await admin.disconnect();
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}

async function waitFor(check: () => boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for Kafka events');
    await new Promise((r) => setTimeout(r, 250));
  }
}

describe('Kafka integration', { skip: !brokers?.length && 'KAFKA_BROKERS not set' }, () => {
  it('streams every event to Kafka in sequence order, and a separate consumer receives them', async () => {
    await waitForKafka(brokers!);
    const topic = `exchange.events.it.${Date.now()}`;
    const app = await createApp({ kafka: { brokers: brokers!, topic } });
    const http = request(app.getHttpServer());

    try {
      await http.post('/accounts/maker/deposits').send({ asset: 'BTC', amount: '1' }).expect(201);
      await http.post('/accounts/taker/deposits').send({ asset: 'USDT', amount: '70000' }).expect(201);
      await http.post('/orders').send({ accountId: 'maker', side: 'sell', price: '65000', quantity: '0.5' }).expect(201);
      await http.post('/orders').send({ accountId: 'taker', side: 'buy', price: '65000', quantity: '0.5' }).expect(201);
      await app.get(KafkaEventSink).flush();

      // 2 deposits, 2 OrderAccepted, 1 TradeExecuted, 2 OrderClosed (maker and taker filled)
      const expected = 7;
      const received: ConsumedEvent[] = [];
      const consumer = await startTradeConsumer({
        brokers: brokers!,
        topic,
        groupId: `it-${Date.now()}`,
        onEvent: (e) => {
          received.push(e);
        },
      });

      try {
        await waitFor(() => received.length >= expected, 60_000);
      } finally {
        await consumer.stop();
      }

      assert.deepEqual(received.map((e) => e.sequence), [1, 2, 3, 4, 5, 6, 7]);
      assert.deepEqual(received.map((e) => e.type), [
        'FundsDeposited',
        'FundsDeposited',
        'OrderAccepted',
        'OrderAccepted',
        'TradeExecuted',
        'OrderClosed',
        'OrderClosed',
      ]);
      const trade = received[4];
      assert.equal(trade.price, '65000.00');
      assert.equal(trade.quantity, '0.5000');
      assert.equal(trade.quoteAmount, '32500.000000');
      assert.equal(trade.buyerAccountId, 'taker');
      assert.equal(trade.sellerAccountId, 'maker');
    } finally {
      await app.close();
    }
  });
});
