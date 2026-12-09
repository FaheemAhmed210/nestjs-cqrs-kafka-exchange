import { Query, QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { formatUnits } from '../../common/decimal.js';
import { ExchangeState } from '../../engine/exchange-state.js';
import { ASSETS, ASSET_SCALE, MARKET, type Asset } from '../../market/market.js';
import { EventLog } from '../../messaging/event-log.js';
import { OrderNotFoundError } from '../errors.js';
import { OrdersProjection, type OrderView } from '../projections/orders.projection.js';
import { TradesProjection } from '../projections/trades.projection.js';

type BalancesView = Record<Asset, { available: string; locked: string; total: string }>;

export class GetBalancesQuery extends Query<BalancesView> {
  constructor(readonly accountId: string) {
    super();
  }
}

@QueryHandler(GetBalancesQuery)
export class GetBalancesHandler implements IQueryHandler<GetBalancesQuery> {
  constructor(private readonly state: ExchangeState) {}
  async execute({ accountId }: GetBalancesQuery) {
    const raw = this.state.ledger.balances(accountId);
    const out = {} as BalancesView;
    for (const a of ASSETS) {
      const s = ASSET_SCALE[a];
      out[a] = {
        available: formatUnits(raw[a].available, s),
        locked: formatUnits(raw[a].locked, s),
        total: formatUnits(raw[a].available + raw[a].locked, s),
      };
    }
    return out;
  }
}

export class GetOrderQuery extends Query<OrderView> {
  constructor(readonly orderId: string) {
    super();
  }
}

@QueryHandler(GetOrderQuery)
export class GetOrderHandler implements IQueryHandler<GetOrderQuery> {
  constructor(private readonly orders: OrdersProjection) {}
  async execute({ orderId }: GetOrderQuery) {
    const view = this.orders.get(orderId);
    if (!view) throw new OrderNotFoundError(orderId);
    return view;
  }
}

export class GetAccountOrdersQuery extends Query<OrderView[]> {
  constructor(readonly accountId: string) {
    super();
  }
}

@QueryHandler(GetAccountOrdersQuery)
export class GetAccountOrdersHandler implements IQueryHandler<GetAccountOrdersQuery> {
  constructor(private readonly orders: OrdersProjection) {}
  async execute({ accountId }: GetAccountOrdersQuery) {
    return this.orders.byAccount(accountId);
  }
}

interface LevelView {
  price: string;
  quantity: string;
  orders: number;
}
interface OrderBookView {
  market: string;
  bids: LevelView[];
  asks: LevelView[];
  spread: string | null;
}

export class GetOrderBookQuery extends Query<OrderBookView> {
  constructor(readonly depth: number) {
    super();
  }
}

/** The book is read straight from the matching engine: it is the source of truth. */
@QueryHandler(GetOrderBookQuery)
export class GetOrderBookHandler implements IQueryHandler<GetOrderBookQuery> {
  constructor(private readonly state: ExchangeState) {}
  async execute({ depth }: GetOrderBookQuery) {
    const { bids, asks } = this.state.book.depth(depth);
    const fmt = (l: { price: bigint; quantity: bigint; orders: number }) => ({
      price: formatUnits(l.price, MARKET.priceScale),
      quantity: formatUnits(l.quantity, MARKET.quantityScale),
      orders: l.orders,
    });
    const { bestBid, bestAsk } = this.state.book;
    return {
      market: MARKET.symbol,
      bids: bids.map(fmt),
      asks: asks.map(fmt),
      spread: bestBid !== undefined && bestAsk !== undefined ? formatUnits(bestAsk - bestBid, MARKET.priceScale) : null,
    };
  }
}

export class GetTradesQuery extends Query<Record<string, unknown>[]> {
  constructor(readonly limit: number) {
    super();
  }
}

@QueryHandler(GetTradesQuery)
export class GetTradesHandler implements IQueryHandler<GetTradesQuery> {
  constructor(private readonly trades: TradesProjection) {}
  async execute({ limit }: GetTradesQuery) {
    return this.trades.recent(limit);
  }
}

export class GetEventsQuery extends Query<Record<string, unknown>[]> {
  constructor(readonly afterSequence: number, readonly limit: number) {
    super();
  }
}

@QueryHandler(GetEventsQuery)
export class GetEventsHandler implements IQueryHandler<GetEventsQuery> {
  constructor(private readonly log: EventLog) {}
  async execute({ afterSequence, limit }: GetEventsQuery) {
    return this.log.after(afterSequence, limit);
  }
}
