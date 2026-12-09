import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DecimalError, formatUnits, parseUnits } from '../src/common/decimal.js';
import { OrderBook, type Side } from '../src/engine/order-book.js';
import { InsufficientFundsError, Ledger } from '../src/accounts/ledger.js';

describe('decimal', () => {
  it('parses decimal strings into exact minor units', () => {
    assert.equal(parseUnits('65000.5', 2), 6_500_050n);
    assert.equal(parseUnits('0.0001', 4), 1n);
    assert.equal(parseUnits('12', 4), 120_000n);
  });

  it('rejects more decimals than the scale allows', () => {
    assert.throws(() => parseUnits('1.23456', 4), DecimalError);
  });

  it('rejects negatives, exponents and junk', () => {
    for (const bad of ['-1', '1e5', '1.', '.5', 'abc', '']) assert.throws(() => parseUnits(bad, 4), DecimalError, bad);
  });

  it('formats minor units with fixed decimals', () => {
    assert.equal(formatUnits(6_500_050n, 2), '65000.50');
    assert.equal(formatUnits(1n, 4), '0.0001');
    assert.equal(formatUnits(0n, 6), '0.000000');
    assert.equal(formatUnits(-150n, 2), '-1.50');
  });

  it('round-trips without loss', () => {
    for (const v of ['0.0001', '123.4500', '99999999.9999']) assert.equal(formatUnits(parseUnits(v, 4), 4), v);
  });
});

let id = 0;
const order = (side: Side, price: number, qty: number, accountId = side === 'buy' ? 'buyer' : 'seller') => ({
  id: `o${++id}`,
  accountId,
  side,
  price: BigInt(price),
  quantity: BigInt(qty),
  seq: id,
});

describe('OrderBook', () => {
  it('rests orders that do not cross', () => {
    const b = new OrderBook();
    assert.equal(b.submit(order('buy', 100, 5)).end, 'rested');
    assert.equal(b.submit(order('sell', 101, 5)).end, 'rested');
    assert.equal(b.bestBid, 100n);
    assert.equal(b.bestAsk, 101n);
  });

  it('matches at the maker price, best price first', () => {
    const b = new OrderBook();
    b.submit(order('sell', 102, 5));
    b.submit(order('sell', 101, 5));
    const r = b.submit(order('buy', 105, 7));
    assert.deepEqual(r.fills.map((f) => [f.price, f.quantity]), [[101n, 5n], [102n, 2n]]);
    assert.equal(r.end, 'filled');
    assert.equal(b.bestAsk, 102n);
  });

  it('gives time priority within a price level', () => {
    const b = new OrderBook();
    const first = order('sell', 100, 3, 's1');
    const second = order('sell', 100, 3, 's2');
    b.submit(first);
    b.submit(second);
    const r = b.submit(order('buy', 100, 4));
    assert.deepEqual(r.fills.map((f) => [f.makerOrderId, f.quantity]), [[first.id, 3n], [second.id, 1n]]);
    assert.equal(b.get(second.id)?.remaining, 2n);
  });

  it('rests the unfilled remainder of a GTC order', () => {
    const b = new OrderBook();
    b.submit(order('sell', 100, 2));
    const taker = order('buy', 100, 5);
    const r = b.submit(taker);
    assert.equal(r.end, 'rested');
    assert.equal(r.remaining, 3n);
    assert.equal(b.get(taker.id)?.remaining, 3n);
    assert.equal(b.bestBid, 100n);
  });

  it('drops the unfilled remainder of an IOC order', () => {
    const b = new OrderBook();
    b.submit(order('sell', 100, 2));
    const taker = order('buy', 100, 5);
    const r = b.submit(taker, 'IOC');
    assert.equal(r.end, 'ioc_expired');
    assert.equal(r.remaining, 3n);
    assert.equal(b.get(taker.id), undefined);
    assert.equal(b.bestBid, undefined);
  });

  it('prevents an account from trading with itself', () => {
    const b = new OrderBook();
    b.submit(order('sell', 100, 5, 'alice'));
    const r = b.submit(order('buy', 100, 5, 'alice'));
    assert.equal(r.end, 'self_trade_prevention');
    assert.equal(r.fills.length, 0);
    assert.equal(b.bestAsk, 100n);
    assert.equal(b.bestBid, undefined);
  });

  it('cancels resting orders', () => {
    const b = new OrderBook();
    const o = order('buy', 100, 5);
    b.submit(o);
    assert.equal(b.cancel(o.id)?.remaining, 5n);
    assert.equal(b.cancel(o.id), undefined);
    assert.equal(b.bestBid, undefined);
  });

  it('aggregates depth by price level', () => {
    const b = new OrderBook();
    b.submit(order('buy', 100, 1));
    b.submit(order('buy', 100, 2));
    b.submit(order('buy', 99, 4));
    assert.deepEqual(b.depth(5).bids, [
      { price: 100n, quantity: 3n, orders: 2 },
      { price: 99n, quantity: 4n, orders: 1 },
    ]);
    assert.equal(b.depth(1).bids.length, 1);
  });

  it('rejects zero quantities, zero prices and duplicate ids', () => {
    const b = new OrderBook();
    assert.throws(() => b.submit(order('buy', 100, 0)), RangeError);
    assert.throws(() => b.submit(order('buy', 0, 1)), RangeError);
    const o = order('buy', 100, 1);
    b.submit(o);
    assert.throws(() => b.submit(o), RangeError);
  });
});

describe('Ledger', () => {
  it('locks, unlocks and transfers between accounts', () => {
    const l = new Ledger();
    l.deposit('a', 'USDT', 1_000n);
    l.lock('a', 'USDT', 600n);
    l.transferLocked('a', 'b', 'USDT', 400n);
    l.unlock('a', 'USDT', 200n);
    assert.deepEqual(l.balances('a').USDT, { available: 600n, locked: 0n });
    assert.deepEqual(l.balances('b').USDT, { available: 400n, locked: 0n });
    assert.deepEqual(l.totals('USDT'), { available: 1_000n, locked: 0n });
  });

  it('refuses to lock more than is available', () => {
    const l = new Ledger();
    l.deposit('a', 'BTC', 5n);
    assert.throws(() => l.lock('a', 'BTC', 6n), InsufficientFundsError);
    assert.deepEqual(l.balances('a').BTC, { available: 5n, locked: 0n });
  });

  it('treats unknown accounts as empty', () => {
    assert.deepEqual(new Ledger().balances('nobody').BTC, { available: 0n, locked: 0n });
  });
});
