import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from './helpers.js';

describe('HTTP API', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;

  before(async () => {
    app = await createApp();
    http = request(app.getHttpServer());
    await http.post('/accounts/alice/deposits').send({ asset: 'USDT', amount: '100000' }).expect(201);
    await http.post('/accounts/bob/deposits').send({ asset: 'BTC', amount: '2' }).expect(201);
  });

  after(() => app.close());

  it('reports deposited balances', async () => {
    const res = await http.get('/accounts/bob/balances').expect(200);
    assert.deepEqual(res.body.BTC, { available: '2.0000', locked: '0.0000', total: '2.0000' });
  });

  it('locks funds for a resting order and shows it on the book', async () => {
    const res = await http.post('/orders').send({ accountId: 'bob', side: 'sell', price: '65000.00', quantity: '0.5' }).expect(201);
    assert.equal(res.body.status, 'open');
    const bal = await http.get('/accounts/bob/balances');
    assert.equal(bal.body.BTC.locked, '0.5000');
    const book = await http.get('/orderbook').expect(200);
    assert.deepEqual(book.body.asks, [{ price: '65000.00', quantity: '0.5000', orders: 1 }]);
  });

  it('matches across levels and settles exactly, with price improvement', async () => {
    await http.post('/orders').send({ accountId: 'bob', side: 'sell', price: '65100.00', quantity: '1' }).expect(201);
    const res = await http.post('/orders').send({ accountId: 'alice', side: 'buy', price: '65100.00', quantity: '0.8' }).expect(201);
    assert.equal(res.body.status, 'filled');
    assert.deepEqual(
      res.body.trades.map((t: { price: string; quantity: string }) => [t.price, t.quantity]),
      [['65000.00', '0.5000'], ['65100.00', '0.3000']],
    );
    // 0.5 x 65000 + 0.3 x 65100 = 52030. Alice reserved 52080 at her limit and got 50 back.
    const alice = (await http.get('/accounts/alice/balances')).body;
    assert.deepEqual(alice.USDT, { available: '47970.000000', locked: '0.000000', total: '47970.000000' });
    assert.equal(alice.BTC.available, '0.8000');
    const bob = (await http.get('/accounts/bob/balances')).body;
    assert.equal(bob.USDT.available, '52030.000000');
    assert.deepEqual(bob.BTC, { available: '0.5000', locked: '0.7000', total: '1.2000' });
  });

  it('builds order and trade read models from events', async () => {
    const orders = (await http.get('/accounts/alice/orders').expect(200)).body;
    assert.equal(orders.at(-1).status, 'filled');
    assert.equal(orders.at(-1).filled, '0.8000');
    const trades = (await http.get('/trades?limit=2').expect(200)).body;
    assert.equal(trades.length, 2);
    assert.equal(trades[0].price, '65100.00'); // newest first
    assert.equal(trades[0].quoteAmount, '19530.000000');
  });

  it('cancels an open order and releases its funds', async () => {
    const placed = (await http.post('/orders').send({ accountId: 'alice', side: 'buy', price: '60000', quantity: '0.1' })).body;
    assert.equal((await http.get('/accounts/alice/balances')).body.USDT.locked, '6000.000000');
    const res = await http.delete(`/orders/${placed.orderId}`).send({ accountId: 'alice' }).expect(200);
    assert.equal(res.body.cancelledQuantity, '0.1000');
    assert.equal((await http.get('/accounts/alice/balances')).body.USDT.locked, '0.000000');
    assert.equal((await http.get(`/orders/${placed.orderId}`)).body.status, 'cancelled');
  });

  it('expires the rest of an IOC order and releases its funds', async () => {
    const res = await http
      .post('/orders')
      .send({ accountId: 'alice', side: 'buy', price: '65100', quantity: '0.72', timeInForce: 'IOC' })
      .expect(201);
    assert.equal(res.body.status, 'expired');
    assert.equal(res.body.filled, '0.7000');
    assert.equal((await http.get('/accounts/alice/balances')).body.USDT.locked, '0.000000');
    assert.deepEqual((await http.get('/orderbook')).body.asks, []);
  });

  it('returns 422 when funds are insufficient, and changes nothing', async () => {
    const before = (await http.get('/accounts/alice/balances')).body;
    const res = await http.post('/orders').send({ accountId: 'alice', side: 'buy', price: '70000', quantity: '100' }).expect(422);
    assert.match(res.body.message, /Insufficient USDT/);
    assert.deepEqual((await http.get('/accounts/alice/balances')).body, before);
  });

  it('validates input', async () => {
    await http.post('/orders').send({ accountId: 'alice', side: 'buy', price: '1e5', quantity: '1' }).expect(400);
    await http.post('/orders').send({ accountId: 'alice', side: 'hold', price: '1', quantity: '1' }).expect(400);
    await http.post('/orders').send({ accountId: 'alice', side: 'buy', price: '1.001', quantity: '1' }).expect(400);
    await http.post('/orders').send({ accountId: 'alice', side: 'buy', price: '0', quantity: '1' }).expect(400);
    await http.post('/orders').send({ accountId: 'alice', side: 'buy', price: '1', quantity: '1', extra: true }).expect(400);
    await http.post('/accounts/bad%20id/deposits').send({ asset: 'BTC', amount: '1' }).expect(400);
    await http.post('/accounts/x/deposits').send({ asset: 'DOGE', amount: '1' }).expect(400);
  });

  it('distinguishes unknown, foreign and already-closed orders on cancel', async () => {
    await http.delete('/orders/00000000-0000-4000-8000-000000000000').send({ accountId: 'alice' }).expect(404);
    const placed = (await http.post('/orders').send({ accountId: 'bob', side: 'sell', price: '90000', quantity: '0.1' })).body;
    await http.delete(`/orders/${placed.orderId}`).send({ accountId: 'alice' }).expect(403);
    await http.delete(`/orders/${placed.orderId}`).send({ accountId: 'bob' }).expect(200);
    await http.delete(`/orders/${placed.orderId}`).send({ accountId: 'bob' }).expect(409);
  });

  it('exposes a gap-free, ordered event stream', async () => {
    const events = (await http.get('/events?limit=1000').expect(200)).body as Array<{ sequence: number; type: string }>;
    assert.ok(events.length > 10);
    events.forEach((e, i) => assert.equal(e.sequence, i + 1));
    const page = (await http.get('/events?after=5&limit=2')).body;
    assert.deepEqual(page.map((e: { sequence: number }) => e.sequence), [6, 7]);
    assert.ok(events.some((e) => e.type === 'TradeExecuted'));
  });
});
