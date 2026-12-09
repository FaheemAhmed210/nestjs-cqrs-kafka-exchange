import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { InsufficientFundsError } from '../src/accounts/ledger.js';
import { ExchangeState } from '../src/engine/exchange-state.js';
import { quoteCost } from '../src/market/market.js';
import { CancelOrderCommand } from '../src/orders/commands/cancel-order.command.js';
import { DepositCommand } from '../src/orders/commands/deposit.command.js';
import { PlaceOrderCommand } from '../src/orders/commands/place-order.command.js';
import { OrdersProjection } from '../src/orders/projections/orders.projection.js';
import { createApp } from './helpers.js';

/** Small seeded PRNG so the random order flow is the same on every run. */
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

describe('invariants under 3,000 random commands', () => {
  let app: INestApplication;
  let commands: CommandBus;
  let state: ExchangeState;
  let orders: OrdersProjection;
  const accounts = ['a1', 'a2', 'a3', 'a4'];
  const deposited = { BTC: 0n, USDT: 0n };

  before(async () => {
    app = await createApp();
    commands = app.get(CommandBus);
    state = app.get(ExchangeState);
    orders = app.get(OrdersProjection);
    for (const a of accounts) {
      await commands.execute(new DepositCommand(a, 'BTC', '10'));
      await commands.execute(new DepositCommand(a, 'USDT', '1000000'));
      deposited.BTC += 100_000n; // 10 BTC at scale 4
      deposited.USDT += 1_000_000_000_000n; // 1,000,000 USDT at scale 6
    }
  });

  after(() => app.close());

  it('never creates or destroys funds, never crosses the book, and locks exactly what open orders need', async () => {
    const rand = rng(42);
    const open: Array<{ id: string; accountId: string }> = [];
    let trades = 0;

    for (let step = 0; step < 3_000; step++) {
      const accountId = accounts[Math.floor(rand() * accounts.length)];
      if (open.length && rand() < 0.15) {
        const [o] = open.splice(Math.floor(rand() * open.length), 1);
        await commands.execute(new CancelOrderCommand(o.id, o.accountId)).catch(() => undefined); // may already be filled
      } else {
        const side = rand() < 0.5 ? 'buy' : 'sell';
        const price = (99 + rand() * 2).toFixed(2);
        const qty = (0.0001 + rand() * 0.5).toFixed(4);
        const tif = rand() < 0.2 ? 'IOC' : 'GTC';
        try {
          const r = await commands.execute(new PlaceOrderCommand(accountId, side, price, qty, tif));
          trades += r.trades.length;
          if (r.status === 'open' || r.status === 'partially_filled') open.push({ id: r.orderId, accountId });
        } catch (e) {
          if (!(e instanceof InsufficientFundsError)) throw e;
        }
      }

      // 1. Supply is conserved: only deposits change totals.
      for (const asset of ['BTC', 'USDT'] as const) {
        const t = state.ledger.totals(asset);
        assert.equal(t.available + t.locked, deposited[asset], `${asset} supply changed at step ${step}`);
      }
      // 2. The book is never crossed after matching.
      const { bestBid, bestAsk } = state.book;
      if (bestBid !== undefined && bestAsk !== undefined) assert.ok(bestBid < bestAsk, `crossed book at step ${step}`);
      // 3. Locked funds equal exactly what the resting orders could still spend.
      let needUsdt = 0n;
      let needBtc = 0n;
      for (const o of state.book.openOrders()) {
        if (o.side === 'buy') needUsdt += quoteCost(o.price, o.remaining);
        else needBtc += o.remaining;
      }
      assert.equal(state.ledger.totals('USDT').locked, needUsdt, `USDT lock mismatch at step ${step}`);
      assert.equal(state.ledger.totals('BTC').locked, needBtc, `BTC lock mismatch at step ${step}`);
    }

    // 4. No balance is ever negative.
    for (const a of accounts) {
      for (const b of Object.values(state.ledger.balances(a))) assert.ok(b.available >= 0n && b.locked >= 0n);
    }
    // 5. The read model agrees with the engine about which orders are open.
    const engineOpen = new Set(state.book.openOrders().map((o) => o.id));
    for (const a of accounts) {
      for (const o of orders.byAccount(a)) {
        const shouldBeOpen = o.status === 'open' || o.status === 'partially_filled';
        assert.equal(engineOpen.has(o.id), shouldBeOpen, `order ${o.id} is ${o.status} in the read model`);
      }
    }
    assert.ok(trades > 500, `expected plenty of trades, got ${trades}`);
  });
});
