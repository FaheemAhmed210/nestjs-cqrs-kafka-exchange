import { Injectable } from '@nestjs/common';
import type { ExchangeEvent } from '../orders/events/events.js';

const KEEP = 10_000;

/** In-process copy of recent events, served at GET /events for local debugging. */
@Injectable()
export class EventLog {
  private readonly events: Record<string, unknown>[] = [];

  append(e: ExchangeEvent): void {
    this.events.push(e.toJSON());
    if (this.events.length > KEEP) this.events.splice(0, this.events.length - KEEP);
  }

  after(sequence: number, limit: number): Record<string, unknown>[] {
    return this.events.filter((e) => (e.sequence as number) > sequence).slice(0, limit);
  }
}
