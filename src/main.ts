import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { configureApp, ExchangeModule } from './exchange.module.js';

const brokers = process.env.KAFKA_BROKERS?.split(',').map((b) => b.trim()).filter(Boolean);

const app = await NestFactory.create(
  ExchangeModule.register({ kafka: brokers?.length ? { brokers, topic: process.env.KAFKA_TOPIC } : undefined }),
);
configureApp(app);

const port = Number(process.env.PORT ?? 3000);
await app.listen(port);
console.log(`Exchange API on http://localhost:${port} (Kafka: ${brokers?.join(', ') || 'off'})`);
