import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import kafkajs, { type Producer } from 'kafkajs';
import { MARKET } from '../market/market.js';
import type { ExchangeEvent } from '../orders/events/events.js';

const { Kafka, logLevel } = kafkajs;

export interface KafkaOptions {
  brokers: string[];
  topic?: string;
  clientId?: string;
}

export const KAFKA_OPTIONS = Symbol('KAFKA_OPTIONS');
export const DEFAULT_TOPIC = 'exchange.events';

/**
 * Streams every domain event to Kafka.
 *
 * Events are keyed by market symbol, so they land on one partition in sequence
 * order. The producer is idempotent with one request in flight, and sends are
 * chained, so the topic order always matches the write side's sequence.
 */
@Injectable()
export class KafkaEventSink implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KafkaEventSink.name);
  private producer: Producer;
  private chain: Promise<unknown> = Promise.resolve();
  readonly topic: string;

  constructor(@Inject(KAFKA_OPTIONS) private readonly options: KafkaOptions) {
    this.topic = options.topic ?? DEFAULT_TOPIC;
  }

  async onModuleInit(): Promise<void> {
    const kafka = new Kafka({
      clientId: this.options.clientId ?? 'exchange-api',
      brokers: this.options.brokers,
      logLevel: logLevel.WARN,
      retry: { retries: 10 },
    });
    const admin = kafka.admin();
    await admin.connect();
    await admin.createTopics({ topics: [{ topic: this.topic, numPartitions: 3 }], waitForLeaders: true });
    await admin.disconnect();

    this.producer = kafka.producer({ idempotent: true, maxInFlightRequests: 1 });
    await this.producer.connect();
    this.logger.log(`Streaming events to Kafka topic "${this.topic}"`);
  }

  publish(e: ExchangeEvent): void {
    const message = {
      key: MARKET.symbol,
      value: JSON.stringify(e),
      headers: { 'event-type': e.type, sequence: String(e.sequence) },
    };
    this.chain = this.chain
      .then(() => this.producer.send({ topic: this.topic, messages: [message] }))
      .catch((err: unknown) => this.logger.error(`Failed to publish event ${e.sequence}: ${String(err)}`));
  }

  /** Resolves when every event published so far has been acknowledged. */
  flush(): Promise<unknown> {
    return this.chain;
  }

  async onModuleDestroy(): Promise<void> {
    await this.flush();
    await this.producer?.disconnect();
  }
}
