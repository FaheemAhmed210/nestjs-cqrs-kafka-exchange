import type { IEvent } from '@nestjs/cqrs';
import { formatUnits } from '../../common/decimal.js';
import type { Side, TimeInForce } from '../../engine/order-book.js';
import { ASSET_SCALE, MARKET, type Asset } from '../../market/market.js';

const price = (v: bigint) => formatUnits(v, MARKET.priceScale);
const qty = (v: bigint) => formatUnits(v, MARKET.quantityScale);

/**
 * Every domain event gets a gap-free `sequence` from the write side. Downstream
 * consumers use it to keep order and to drop duplicates (at-least-once delivery).
 * Amounts stay bigint in memory and serialize as exact decimal strings.
 */
export abstract class ExchangeEvent implements IEvent {
  abstract readonly type: string;
  sequence: number;
  occurredAt: string;
  readonly market = MARKET.symbol;

  protected abstract payload(): Record<string, unknown>;

  toJSON(): Record<string, unknown> {
    return { type: this.type, sequence: this.sequence, occurredAt: this.occurredAt, market: this.market, ...this.payload() };
  }
}

export class FundsDeposited extends ExchangeEvent {
  readonly type = 'FundsDeposited';
  constructor(readonly accountId: string, readonly asset: Asset, readonly amount: bigint) {
    super();
  }
  protected payload() {
    return { accountId: this.accountId, asset: this.asset, amount: formatUnits(this.amount, ASSET_SCALE[this.asset]) };
  }
}

export class OrderAccepted extends ExchangeEvent {
  readonly type = 'OrderAccepted';
  constructor(
    readonly orderId: string,
    readonly accountId: string,
    readonly side: Side,
    readonly price: bigint,
    readonly quantity: bigint,
    readonly timeInForce: TimeInForce,
  ) {
    super();
  }
  protected payload() {
    return {
      orderId: this.orderId,
      accountId: this.accountId,
      side: this.side,
      price: price(this.price),
      quantity: qty(this.quantity),
      timeInForce: this.timeInForce,
    };
  }
}

export class TradeExecuted extends ExchangeEvent {
  readonly type = 'TradeExecuted';
  constructor(
    readonly tradeId: string,
    readonly price: bigint,
    readonly quantity: bigint,
    readonly buyOrderId: string,
    readonly sellOrderId: string,
    readonly buyerAccountId: string,
    readonly sellerAccountId: string,
    readonly takerSide: Side,
  ) {
    super();
  }
  protected payload() {
    return {
      tradeId: this.tradeId,
      price: price(this.price),
      quantity: qty(this.quantity),
      quoteAmount: formatUnits(this.price * this.quantity, ASSET_SCALE.USDT),
      buyOrderId: this.buyOrderId,
      sellOrderId: this.sellOrderId,
      buyerAccountId: this.buyerAccountId,
      sellerAccountId: this.sellerAccountId,
      takerSide: this.takerSide,
    };
  }
}

export type CloseReason = 'filled' | 'cancelled' | 'ioc_expired' | 'self_trade_prevention';

export class OrderClosed extends ExchangeEvent {
  readonly type = 'OrderClosed';
  constructor(
    readonly orderId: string,
    readonly accountId: string,
    readonly reason: CloseReason,
    /** Quantity left unfilled when the order closed. */
    readonly remaining: bigint,
  ) {
    super();
  }
  protected payload() {
    return { orderId: this.orderId, accountId: this.accountId, reason: this.reason, remaining: qty(this.remaining) };
  }
}
