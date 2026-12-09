import { Command, CommandHandler, EventBus, type ICommandHandler } from '@nestjs/cqrs';
import { formatUnits } from '../../common/decimal.js';
import { ExchangeState } from '../../engine/exchange-state.js';
import { MARKET, quoteCost } from '../../market/market.js';
import { OrderNotFoundError, OrderNotOpenError, OrderOwnershipError } from '../errors.js';
import { OrderClosed } from '../events/events.js';

export class CancelOrderCommand extends Command<{ orderId: string; cancelledQuantity: string }> {
  constructor(readonly orderId: string, readonly accountId: string) {
    super();
  }
}

@CommandHandler(CancelOrderCommand)
export class CancelOrderHandler implements ICommandHandler<CancelOrderCommand> {
  constructor(private readonly state: ExchangeState, private readonly events: EventBus) {}

  async execute({ orderId, accountId }: CancelOrderCommand) {
    const owner = this.state.orderOwners.get(orderId);
    if (!owner) throw new OrderNotFoundError(orderId);
    if (owner !== accountId) throw new OrderOwnershipError(orderId);

    const order = this.state.book.cancel(orderId);
    if (!order) throw new OrderNotOpenError(orderId);

    const released = order.side === 'buy' ? quoteCost(order.price, order.remaining) : order.remaining;
    this.state.ledger.unlock(accountId, order.side === 'buy' ? 'USDT' : 'BTC', released);
    this.events.publish(this.state.stamp(new OrderClosed(orderId, accountId, 'cancelled', order.remaining)));

    return { orderId, cancelledQuantity: formatUnits(order.remaining, MARKET.quantityScale) };
  }
}
