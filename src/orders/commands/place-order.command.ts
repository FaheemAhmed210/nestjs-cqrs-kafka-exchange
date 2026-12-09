import { Command, CommandHandler, EventBus, type ICommandHandler } from '@nestjs/cqrs';
import { DecimalError, formatUnits, parseUnits } from '../../common/decimal.js';
import { ExchangeState } from '../../engine/exchange-state.js';
import type { Side, TimeInForce } from '../../engine/order-book.js';
import { MARKET, quoteCost } from '../../market/market.js';
import { ExchangeEvent, OrderAccepted, OrderClosed, TradeExecuted } from '../events/events.js';

export interface PlaceOrderResult {
  orderId: string;
  status: 'open' | 'partially_filled' | 'filled' | 'expired' | 'cancelled';
  filled: string;
  remaining: string;
  trades: Array<{ tradeId: string; price: string; quantity: string }>;
}

export class PlaceOrderCommand extends Command<PlaceOrderResult> {
  constructor(
    readonly accountId: string,
    readonly side: Side,
    readonly price: string,
    readonly quantity: string,
    readonly timeInForce: TimeInForce = 'GTC',
  ) {
    super();
  }
}

@CommandHandler(PlaceOrderCommand)
export class PlaceOrderHandler implements ICommandHandler<PlaceOrderCommand> {
  constructor(private readonly state: ExchangeState, private readonly events: EventBus) {}

  async execute(cmd: PlaceOrderCommand): Promise<PlaceOrderResult> {
    const price = parseUnits(cmd.price, MARKET.priceScale, 'price');
    const quantity = parseUnits(cmd.quantity, MARKET.quantityScale, 'quantity');
    if (price === 0n) throw new DecimalError('price must be greater than zero');
    if (quantity === 0n) throw new DecimalError('quantity must be greater than zero');

    const { state } = this;
    const { ledger, book } = state;

    // 1. Reserve funds first. If this throws, nothing has changed.
    if (cmd.side === 'buy') ledger.lock(cmd.accountId, 'USDT', quoteCost(price, quantity));
    else ledger.lock(cmd.accountId, 'BTC', quantity);

    const orderId = state.newId();
    state.orderOwners.set(orderId, cmd.accountId);
    const out: ExchangeEvent[] = [
      state.stamp(new OrderAccepted(orderId, cmd.accountId, cmd.side, price, quantity, cmd.timeInForce)),
    ];

    // 2. Match.
    const result = book.submit(
      { id: orderId, accountId: cmd.accountId, side: cmd.side, price, quantity, seq: state.nextOrderSeq() },
      cmd.timeInForce,
    );

    // 3. Settle every fill at the maker's price.
    const trades: PlaceOrderResult['trades'] = [];
    for (const f of result.fills) {
      const takerBuys = f.takerSide === 'buy';
      const buyer = takerBuys ? f.takerAccountId : f.makerAccountId;
      const seller = takerBuys ? f.makerAccountId : f.takerAccountId;
      const buyerLimit = takerBuys ? price : f.price;

      ledger.transferLocked(seller, buyer, 'BTC', f.quantity);
      ledger.transferLocked(buyer, seller, 'USDT', quoteCost(f.price, f.quantity));
      // A buyer who reserved at a higher limit gets the difference back.
      const improvement = quoteCost(buyerLimit - f.price, f.quantity);
      if (improvement > 0n) ledger.unlock(buyer, 'USDT', improvement);

      const tradeId = state.newId();
      out.push(
        state.stamp(
          new TradeExecuted(
            tradeId,
            f.price,
            f.quantity,
            takerBuys ? f.takerOrderId : f.makerOrderId,
            takerBuys ? f.makerOrderId : f.takerOrderId,
            buyer,
            seller,
            f.takerSide,
          ),
        ),
      );
      if (f.makerFullyFilled) out.push(state.stamp(new OrderClosed(f.makerOrderId, f.makerAccountId, 'filled', 0n)));
      trades.push({
        tradeId,
        price: formatUnits(f.price, MARKET.priceScale),
        quantity: formatUnits(f.quantity, MARKET.quantityScale),
      });
    }

    // 4. Close or rest the incoming order; release funds that will never trade.
    let status: PlaceOrderResult['status'];
    if (result.end === 'filled') {
      out.push(state.stamp(new OrderClosed(orderId, cmd.accountId, 'filled', 0n)));
      status = 'filled';
    } else if (result.end === 'rested') {
      status = result.fills.length ? 'partially_filled' : 'open';
    } else {
      if (cmd.side === 'buy') ledger.unlock(cmd.accountId, 'USDT', quoteCost(price, result.remaining));
      else ledger.unlock(cmd.accountId, 'BTC', result.remaining);
      out.push(state.stamp(new OrderClosed(orderId, cmd.accountId, result.end, result.remaining)));
      status = result.end === 'ioc_expired' ? 'expired' : 'cancelled';
    }

    // 5. Publish only after the state change is complete.
    for (const e of out) this.events.publish(e);

    return {
      orderId,
      status,
      filled: formatUnits(quantity - result.remaining, MARKET.quantityScale),
      remaining: formatUnits(result.end === 'rested' ? result.remaining : 0n, MARKET.quantityScale),
      trades,
    };
  }
}
