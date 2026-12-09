import { IsIn, IsOptional, IsString, Matches } from 'class-validator';
import type { Side, TimeInForce } from '../../engine/order-book.js';
import { ASSETS, type Asset } from '../../market/market.js';

const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
export const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export class DepositDto {
  @IsIn(ASSETS)
  asset: Asset;

  @IsString()
  @Matches(DECIMAL, { message: 'amount must be a decimal string such as "1000.50"' })
  amount: string;
}

export class PlaceOrderDto {
  @IsString()
  @Matches(ACCOUNT_ID, { message: 'accountId must be 1-64 letters, digits, "_" or "-"' })
  accountId: string;

  @IsIn(['buy', 'sell'])
  side: Side;

  @IsString()
  @Matches(DECIMAL, { message: 'price must be a decimal string such as "65000.50"' })
  price: string;

  @IsString()
  @Matches(DECIMAL, { message: 'quantity must be a decimal string such as "0.0150"' })
  quantity: string;

  @IsOptional()
  @IsIn(['GTC', 'IOC'])
  timeInForce?: TimeInForce;
}

export class CancelOrderDto {
  @IsString()
  @Matches(ACCOUNT_ID, { message: 'accountId must be 1-64 letters, digits, "_" or "-"' })
  accountId: string;
}
