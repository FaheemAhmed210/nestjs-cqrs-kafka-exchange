import { Injectable, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { EventBus } from '@nestjs/cqrs';
import type { Subscription } from 'rxjs';
import { ExchangeEvent } from '../orders/events/events.js';
import { EventLog } from './event-log.js';
import { KafkaEventSink } from './kafka.js';

/** Copies every event from the CQRS event bus to the local log and, if configured, to Kafka. */
@Injectable()
export class EventStreamer implements OnModuleInit, OnModuleDestroy {
  private sub?: Subscription;

  constructor(
    private readonly bus: EventBus,
    private readonly log: EventLog,
    @Optional() private readonly kafka?: KafkaEventSink,
  ) {}

  onModuleInit(): void {
    this.sub = this.bus.subscribe((e) => {
      if (!(e instanceof ExchangeEvent)) return;
      this.log.append(e);
      this.kafka?.publish(e);
    });
  }

  onModuleDestroy(): void {
    this.sub?.unsubscribe();
  }
}
