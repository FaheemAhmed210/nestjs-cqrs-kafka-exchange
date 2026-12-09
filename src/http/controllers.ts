import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query as QueryParam,
  type PipeTransform,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { MARKET } from '../market/market.js';
import { CancelOrderCommand } from '../orders/commands/cancel-order.command.js';
import { DepositCommand } from '../orders/commands/deposit.command.js';
import { PlaceOrderCommand } from '../orders/commands/place-order.command.js';
import { ACCOUNT_ID, CancelOrderDto, DepositDto, PlaceOrderDto } from '../orders/dto/dto.js';
import {
  GetAccountOrdersQuery,
  GetBalancesQuery,
  GetEventsQuery,
  GetOrderBookQuery,
  GetOrderQuery,
  GetTradesQuery,
} from '../orders/queries/queries.js';

class AccountIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!ACCOUNT_ID.test(value)) throw new BadRequestException('accountId must be 1-64 letters, digits, "_" or "-"');
    return value;
  }
}

/** Parses an optional integer query parameter and clamps it to [min, max]. */
const intParam = (raw: string | undefined, fallback: number, min: number, max: number): number => {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) throw new BadRequestException(`expected an integer, got "${raw}"`);
  return Math.min(max, Math.max(min, n));
};

@Controller('accounts/:accountId')
export class AccountsController {
  constructor(private readonly commands: CommandBus, private readonly queries: QueryBus) {}

  @Post('deposits')
  @HttpCode(201)
  async deposit(@Param('accountId', AccountIdPipe) accountId: string, @Body() dto: DepositDto) {
    await this.commands.execute(new DepositCommand(accountId, dto.asset, dto.amount));
    return this.queries.execute(new GetBalancesQuery(accountId));
  }

  @Get('balances')
  balances(@Param('accountId', AccountIdPipe) accountId: string) {
    return this.queries.execute(new GetBalancesQuery(accountId));
  }

  @Get('orders')
  orders(@Param('accountId', AccountIdPipe) accountId: string) {
    return this.queries.execute(new GetAccountOrdersQuery(accountId));
  }
}

@Controller('orders')
export class OrdersController {
  constructor(private readonly commands: CommandBus, private readonly queries: QueryBus) {}

  @Post()
  @HttpCode(201)
  place(@Body() dto: PlaceOrderDto) {
    return this.commands.execute(new PlaceOrderCommand(dto.accountId, dto.side, dto.price, dto.quantity, dto.timeInForce));
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.queries.execute(new GetOrderQuery(id));
  }

  @Delete(':id')
  cancel(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CancelOrderDto) {
    return this.commands.execute(new CancelOrderCommand(id, dto.accountId));
  }
}

@Controller()
export class MarketController {
  constructor(private readonly queries: QueryBus) {}

  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Get('market')
  market() {
    return MARKET;
  }

  @Get('orderbook')
  orderBook(@QueryParam('depth') depth?: string) {
    return this.queries.execute(new GetOrderBookQuery(intParam(depth, 10, 1, 100)));
  }

  @Get('trades')
  trades(@QueryParam('limit') limit?: string) {
    return this.queries.execute(new GetTradesQuery(intParam(limit, 50, 1, 500)));
  }

  @Get('events')
  events(@QueryParam('after') after?: string, @QueryParam('limit') limit?: string) {
    return this.queries.execute(new GetEventsQuery(intParam(after, 0, 0, Number.MAX_SAFE_INTEGER), intParam(limit, 100, 1, 1000)));
  }
}
