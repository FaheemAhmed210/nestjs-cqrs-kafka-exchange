import kafkajs from 'kafkajs';
import { DEFAULT_TOPIC } from '../messaging/kafka.js';

const { Kafka, logLevel } = kafkajs;

export interface ConsumedEvent {
  type: string;
  sequence: number;
  [key: string]: unknown;
}

export interface TradeConsumerOptions {
  brokers: string[];
  topic?: string;
  groupId?: string;
  fromBeginning?: boolean;
  onEvent: (event: ConsumedEvent) => void | Promise<void>;
}

/**
 * A separate downstream service: it reads the exchange's event stream from Kafka.
 *
 * Delivery is at-least-once, so it remembers the highest sequence it has
 * handled and skips anything at or below it. Handling a redelivered event twice
 * is harmless.
 */
export async function startTradeConsumer(opts: TradeConsumerOptions) {
  const kafka = new Kafka({ clientId: 'trade-consumer', brokers: opts.brokers, logLevel: logLevel.WARN, retry: { retries: 10 } });
  const consumer = kafka.consumer({ groupId: opts.groupId ?? 'trade-notifier' });
  let lastSequence = 0;

  await consumer.connect();
  await consumer.subscribe({ topic: opts.topic ?? DEFAULT_TOPIC, fromBeginning: opts.fromBeginning ?? true });
  await consumer.run({
    eachMessage: async ({ message }) => {
      if (!message.value) return;
      const event = JSON.parse(message.value.toString()) as ConsumedEvent;
      if (event.sequence <= lastSequence) return; // duplicate after a retry or rebalance
      lastSequence = event.sequence;
      await opts.onEvent(event);
    },
  });

  return {
    get lastSequence() {
      return lastSequence;
    },
    stop: () => consumer.disconnect(),
  };
}
