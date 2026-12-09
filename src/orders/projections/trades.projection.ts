import { EventsHandler, type IEventHandler } from '@nestjs/cqrs';
import { TradeExecuted } from '../events/events.js';

const KEEP = 1_000;

/** Read model: the most recent trades, newest first. */
@EventsHandler(TradeExecuted)
export class TradesProjection implements IEventHandler<TradeExecuted> {
  private readonly trades: Record<string, unknown>[] = [];

  handle(e: TradeExecuted): void {
    this.trades.unshift(e.toJSON());
    if (this.trades.length > KEEP) this.trades.length = KEEP;
  }

  recent(limit: number): Record<string, unknown>[] {
    return this.trades.slice(0, limit);
  }
}
