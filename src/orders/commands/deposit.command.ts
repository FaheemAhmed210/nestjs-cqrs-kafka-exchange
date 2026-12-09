import { Command, CommandHandler, EventBus, type ICommandHandler } from '@nestjs/cqrs';
import { parseUnits } from '../../common/decimal.js';
import { ExchangeState } from '../../engine/exchange-state.js';
import { ASSET_SCALE, type Asset } from '../../market/market.js';
import { FundsDeposited } from '../events/events.js';

export class DepositCommand extends Command<{ sequence: number }> {
  constructor(readonly accountId: string, readonly asset: Asset, readonly amount: string) {
    super();
  }
}

@CommandHandler(DepositCommand)
export class DepositHandler implements ICommandHandler<DepositCommand> {
  constructor(private readonly state: ExchangeState, private readonly events: EventBus) {}

  async execute({ accountId, asset, amount }: DepositCommand) {
    const units = parseUnits(amount, ASSET_SCALE[asset], 'amount');
    if (units === 0n) throw new RangeError('amount must be greater than zero');
    this.state.ledger.deposit(accountId, asset, units);
    const event = this.state.stamp(new FundsDeposited(accountId, asset, units));
    this.events.publish(event);
    return { sequence: event.sequence };
  }
}
