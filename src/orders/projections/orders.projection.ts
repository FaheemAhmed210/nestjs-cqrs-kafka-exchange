import { EventsHandler, type IEventHandler } from '@nestjs/cqrs';
import { formatUnits } from '../../common/decimal.js';
import type { Side, TimeInForce } from '../../engine/order-book.js';
import { MARKET } from '../../market/market.js';
import { OrderAccepted, OrderClosed, TradeExecuted, type CloseReason } from '../events/events.js';

export type OrderStatus = 'open' | 'partially_filled' | 'filled' | 'cancelled' | 'expired';

interface OrderRow {
  id: string;
  accountId: string;
  side: Side;
  price: bigint;
  quantity: bigint;
  filled: bigint;
  timeInForce: TimeInForce;
  status: OrderStatus;
  closeReason?: CloseReason;
  createdAt: string;
  updatedAt: string;
}

export interface OrderView {
  id: string;
  accountId: string;
  side: Side;
  price: string;
  quantity: string;
  filled: string;
  timeInForce: TimeInForce;
  status: OrderStatus;
  closeReason?: CloseReason;
  createdAt: string;
  updatedAt: string;
}

/** Read model: one row per order, built only from events. */
@EventsHandler(OrderAccepted, TradeExecuted, OrderClosed)
export class OrdersProjection implements IEventHandler<OrderAccepted | TradeExecuted | OrderClosed> {
  private readonly rows = new Map<string, OrderRow>();

  handle(e: OrderAccepted | TradeExecuted | OrderClosed): void {
    if (e instanceof OrderAccepted) {
      this.rows.set(e.orderId, {
        id: e.orderId,
        accountId: e.accountId,
        side: e.side,
        price: e.price,
        quantity: e.quantity,
        filled: 0n,
        timeInForce: e.timeInForce,
        status: 'open',
        createdAt: e.occurredAt,
        updatedAt: e.occurredAt,
      });
    } else if (e instanceof TradeExecuted) {
      for (const id of [e.buyOrderId, e.sellOrderId]) {
        const row = this.rows.get(id);
        if (!row) continue;
        row.filled += e.quantity;
        row.status = row.filled === row.quantity ? 'filled' : 'partially_filled';
        row.updatedAt = e.occurredAt;
      }
    } else {
      const row = this.rows.get(e.orderId);
      if (!row) return;
      row.closeReason = e.reason;
      row.status = e.reason === 'filled' ? 'filled' : e.reason === 'ioc_expired' ? 'expired' : 'cancelled';
      row.updatedAt = e.occurredAt;
    }
  }

  get(id: string): OrderView | undefined {
    const r = this.rows.get(id);
    return r && toView(r);
  }

  byAccount(accountId: string): OrderView[] {
    return [...this.rows.values()].filter((r) => r.accountId === accountId).map(toView);
  }
}

function toView(r: OrderRow): OrderView {
  return {
    ...r,
    price: formatUnits(r.price, MARKET.priceScale),
    quantity: formatUnits(r.quantity, MARKET.quantityScale),
    filled: formatUnits(r.filled, MARKET.quantityScale),
  };
}
