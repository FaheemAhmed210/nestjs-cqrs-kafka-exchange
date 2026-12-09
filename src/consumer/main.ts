import { startTradeConsumer } from './trade-consumer.js';

const brokers = (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(',').map((b) => b.trim());

const consumer = await startTradeConsumer({
  brokers,
  topic: process.env.KAFKA_TOPIC,
  onEvent: (e) => {
    if (e.type === 'TradeExecuted') {
      console.log(`#${e.sequence} trade ${e.quantity} BTC @ ${e.price} USDT (buyer ${e.buyerAccountId}, seller ${e.sellerAccountId})`);
    } else {
      console.log(`#${e.sequence} ${e.type}`);
    }
  },
});

console.log(`Trade consumer listening on ${brokers.join(', ')}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await consumer.stop();
    process.exit(0);
  });
}
