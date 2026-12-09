import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { configureApp, ExchangeModule, type ExchangeModuleOptions } from '../src/exchange.module.js';

export async function createApp(options: ExchangeModuleOptions = {}): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [ExchangeModule.register(options)] }).compile();
  const app = configureApp(moduleRef.createNestApplication({ logger: false }));
  await app.init();
  return app;
}
