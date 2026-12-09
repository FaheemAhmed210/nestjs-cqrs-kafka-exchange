import { Module, ValidationPipe, type DynamicModule, type INestApplication, type Provider } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { ExchangeState } from './engine/exchange-state.js';
import { AccountsController, MarketController, OrdersController } from './http/controllers.js';
import { DomainErrorFilter } from './http/domain-error.filter.js';
import { EventLog } from './messaging/event-log.js';
import { EventStreamer } from './messaging/event-streamer.js';
import { KAFKA_OPTIONS, KafkaEventSink, type KafkaOptions } from './messaging/kafka.js';
import { CancelOrderHandler } from './orders/commands/cancel-order.command.js';
import { DepositHandler } from './orders/commands/deposit.command.js';
import { PlaceOrderHandler } from './orders/commands/place-order.command.js';
import { OrdersProjection } from './orders/projections/orders.projection.js';
import { TradesProjection } from './orders/projections/trades.projection.js';
import {
  GetAccountOrdersHandler,
  GetBalancesHandler,
  GetEventsHandler,
  GetOrderBookHandler,
  GetOrderHandler,
  GetTradesHandler,
} from './orders/queries/queries.js';

export interface ExchangeModuleOptions {
  /** Omit to run without Kafka (events still go to GET /events). */
  kafka?: KafkaOptions;
}

@Module({})
export class ExchangeModule {
  static register(options: ExchangeModuleOptions = {}): DynamicModule {
    const kafka: Provider[] = options.kafka
      ? [{ provide: KAFKA_OPTIONS, useValue: options.kafka }, KafkaEventSink]
      : [];
    return {
      module: ExchangeModule,
      imports: [CqrsModule.forRoot()],
      controllers: [AccountsController, OrdersController, MarketController],
      providers: [
        ExchangeState,
        EventLog,
        EventStreamer,
        ...kafka,
        DepositHandler,
        PlaceOrderHandler,
        CancelOrderHandler,
        OrdersProjection,
        TradesProjection,
        GetBalancesHandler,
        GetOrderHandler,
        GetAccountOrdersHandler,
        GetOrderBookHandler,
        GetTradesHandler,
        GetEventsHandler,
      ],
    };
  }
}

/** Shared by main.ts and the e2e tests so both run the same pipeline. */
export function configureApp(app: INestApplication): INestApplication {
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new DomainErrorFilter());
  app.enableShutdownHooks();
  return app;
}
