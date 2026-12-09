import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Ledger } from '../accounts/ledger.js';
import { OrderBook } from './order-book.js';
import type { ExchangeEvent } from '../orders/events/events.js';

/**
 * The write side's state: the order book, the ledger and the event sequence.
 * Only command handlers change it. Node runs each handler to completion without
 * interleaving (no awaits inside), so every command is applied atomically.
 */
@Injectable()
export class ExchangeState {
  readonly book = new OrderBook();
  readonly ledger = new Ledger();
  /** Owner of every order ever accepted, to tell "closed" apart from "never existed". */
  readonly orderOwners = new Map<string, string>();

  private eventSeq = 0;
  private orderSeq = 0;

  nextOrderSeq(): number {
    return ++this.orderSeq;
  }

  newId(): string {
    return randomUUID();
  }

  /** Gives an event its gap-free sequence number and timestamp. */
  stamp<T extends ExchangeEvent>(event: T): T {
    event.sequence = ++this.eventSeq;
    event.occurredAt = new Date().toISOString();
    return event;
  }
}
