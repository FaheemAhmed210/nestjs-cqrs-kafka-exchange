import { minBig } from '../common/decimal.js';

export type Side = 'buy' | 'sell';
export type TimeInForce = 'GTC' | 'IOC';

export interface BookOrder {
  id: string;
  accountId: string;
  side: Side;
  /** Limit price in price minor units. */
  price: bigint;
  quantity: bigint;
  remaining: bigint;
  /** Arrival order, for time priority within a price level. */
  seq: number;
}

export interface Fill {
  makerOrderId: string;
  makerAccountId: string;
  takerOrderId: string;
  takerAccountId: string;
  takerSide: Side;
  /** Trades always execute at the maker's (resting) price. */
  price: bigint;
  quantity: bigint;
  makerFullyFilled: boolean;
}

export type EndReason = 'filled' | 'rested' | 'ioc_expired' | 'self_trade_prevention';

export interface MatchResult {
  fills: Fill[];
  remaining: bigint;
  end: EndReason;
}

export interface DepthLevel {
  price: bigint;
  quantity: bigint;
  orders: number;
}

/**
 * Price-time priority limit order book for one market.
 *
 * Pure and synchronous: no I/O, no clocks, no randomness. The same sequence of
 * inputs always produces the same trades, which makes it easy to test and to
 * replay from an event log.
 */
export class OrderBook {
  /** Best (highest) price first, then oldest first. */
  private readonly bids: BookOrder[] = [];
  /** Best (lowest) price first, then oldest first. */
  private readonly asks: BookOrder[] = [];
  private readonly byId = new Map<string, BookOrder>();

  submit(input: Omit<BookOrder, 'remaining'>, tif: TimeInForce = 'GTC'): MatchResult {
    if (input.quantity <= 0n) throw new RangeError('quantity must be positive');
    if (input.price <= 0n) throw new RangeError('price must be positive');
    if (this.byId.has(input.id)) throw new RangeError(`duplicate order id ${input.id}`);

    const taker: BookOrder = { ...input, remaining: input.quantity };
    const opposite = taker.side === 'buy' ? this.asks : this.bids;
    const crosses = (makerPrice: bigint) => (taker.side === 'buy' ? makerPrice <= taker.price : makerPrice >= taker.price);
    const fills: Fill[] = [];

    while (taker.remaining > 0n && opposite.length > 0 && crosses(opposite[0].price)) {
      const maker = opposite[0];
      // Self-trade prevention: never match an account against itself.
      // The incoming order stops here; resting orders are left untouched.
      if (maker.accountId === taker.accountId) {
        return { fills, remaining: taker.remaining, end: 'self_trade_prevention' };
      }
      const qty = minBig(taker.remaining, maker.remaining);
      maker.remaining -= qty;
      taker.remaining -= qty;
      const makerFullyFilled = maker.remaining === 0n;
      if (makerFullyFilled) {
        opposite.shift();
        this.byId.delete(maker.id);
      }
      fills.push({
        makerOrderId: maker.id,
        makerAccountId: maker.accountId,
        takerOrderId: taker.id,
        takerAccountId: taker.accountId,
        takerSide: taker.side,
        price: maker.price,
        quantity: qty,
        makerFullyFilled,
      });
    }

    if (taker.remaining === 0n) return { fills, remaining: 0n, end: 'filled' };
    if (tif === 'IOC') return { fills, remaining: taker.remaining, end: 'ioc_expired' };
    this.rest(taker);
    return { fills, remaining: taker.remaining, end: 'rested' };
  }

  /** Removes a resting order. Returns it, or undefined if it is not on the book. */
  cancel(orderId: string): BookOrder | undefined {
    const order = this.byId.get(orderId);
    if (!order) return undefined;
    const side = order.side === 'buy' ? this.bids : this.asks;
    side.splice(side.indexOf(order), 1);
    this.byId.delete(orderId);
    return order;
  }

  get(orderId: string): Readonly<BookOrder> | undefined {
    return this.byId.get(orderId);
  }

  get bestBid(): bigint | undefined {
    return this.bids[0]?.price;
  }

  get bestAsk(): bigint | undefined {
    return this.asks[0]?.price;
  }

  /** Resting orders, for invariant checks and snapshots. */
  openOrders(): ReadonlyArray<Readonly<BookOrder>> {
    return [...this.bids, ...this.asks];
  }

  /** Aggregated price levels, best first. */
  depth(levels = 10): { bids: DepthLevel[]; asks: DepthLevel[] } {
    return { bids: aggregate(this.bids, levels), asks: aggregate(this.asks, levels) };
  }

  private rest(order: BookOrder): void {
    const side = order.side === 'buy' ? this.bids : this.asks;
    const better = (a: bigint, b: bigint) => (order.side === 'buy' ? a > b : a < b);
    // Insert after every order with a better or equal price (time priority).
    let i = side.findIndex((o) => better(order.price, o.price));
    if (i === -1) i = side.length;
    side.splice(i, 0, order);
    this.byId.set(order.id, order);
  }
}

function aggregate(side: BookOrder[], levels: number): DepthLevel[] {
  const out: DepthLevel[] = [];
  for (const o of side) {
    const last = out[out.length - 1];
    if (last && last.price === o.price) {
      last.quantity += o.remaining;
      last.orders++;
    } else {
      if (out.length === levels) break;
      out.push({ price: o.price, quantity: o.remaining, orders: 1 });
    }
  }
  return out;
}
