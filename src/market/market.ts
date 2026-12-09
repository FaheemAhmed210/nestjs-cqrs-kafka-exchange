/**
 * One spot market, BTC-USDT.
 *
 * Prices have 2 decimals and quantities 4, so price x quantity is exact at
 * 6 decimals. USDT balances are kept at scale 6 and BTC at scale 4: every
 * trade settles with integer arithmetic and no rounding.
 */
export const MARKET = {
  symbol: 'BTC-USDT',
  base: 'BTC',
  quote: 'USDT',
  priceScale: 2,
  quantityScale: 4,
} as const;

export type Asset = 'BTC' | 'USDT';
export const ASSETS: readonly Asset[] = ['BTC', 'USDT'];

export const ASSET_SCALE: Record<Asset, number> = {
  BTC: MARKET.quantityScale,
  USDT: MARKET.priceScale + MARKET.quantityScale,
};

/** Quote cost in USDT minor units (scale 6) for a price (scale 2) and quantity (scale 4). */
export const quoteCost = (price: bigint, quantity: bigint): bigint => price * quantity;
