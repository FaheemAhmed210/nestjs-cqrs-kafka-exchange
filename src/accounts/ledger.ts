import { formatUnits } from '../common/decimal.js';
import { ASSETS, ASSET_SCALE, type Asset } from '../market/market.js';

export class InsufficientFundsError extends Error {
  constructor(readonly asset: Asset, readonly needed: bigint, readonly available: bigint) {
    super(
      `Insufficient ${asset}: needed ${formatUnits(needed, ASSET_SCALE[asset])}, available ${formatUnits(available, ASSET_SCALE[asset])}`,
    );
    this.name = 'InsufficientFundsError';
  }
}

export interface Balance {
  available: bigint;
  locked: bigint;
}

/**
 * Account balances in bigint minor units. Funds move only between `available`
 * and `locked`, or from one account to another, so total supply per asset
 * changes only on deposit. The tests check that invariant after every step.
 */
export class Ledger {
  private readonly accounts = new Map<string, Map<Asset, Balance>>();

  deposit(accountId: string, asset: Asset, amount: bigint): void {
    if (amount <= 0n) throw new RangeError('deposit must be positive');
    this.bal(accountId, asset).available += amount;
  }

  /** Moves funds from available to locked, for an open order. */
  lock(accountId: string, asset: Asset, amount: bigint): void {
    const b = this.bal(accountId, asset);
    if (b.available < amount) throw new InsufficientFundsError(asset, amount, b.available);
    b.available -= amount;
    b.locked += amount;
  }

  /** Moves funds from locked back to available, for a cancel or price improvement. */
  unlock(accountId: string, asset: Asset, amount: bigint): void {
    const b = this.bal(accountId, asset);
    if (b.locked < amount) throw new Error(`ledger invariant broken: unlock ${amount} > locked ${b.locked}`);
    b.locked -= amount;
    b.available += amount;
  }

  /** Pays from one account's locked funds into another account's available funds. */
  transferLocked(from: string, to: string, asset: Asset, amount: bigint): void {
    const src = this.bal(from, asset);
    if (src.locked < amount) throw new Error(`ledger invariant broken: transfer ${amount} > locked ${src.locked}`);
    src.locked -= amount;
    this.bal(to, asset).available += amount;
  }

  balances(accountId: string): Record<Asset, Balance> {
    const out = {} as Record<Asset, Balance>;
    for (const a of ASSETS) out[a] = { ...this.bal(accountId, a) };
    return out;
  }

  /** Sum over all accounts, for invariant checks. */
  totals(asset: Asset): Balance {
    let available = 0n;
    let locked = 0n;
    for (const m of this.accounts.values()) {
      const b = m.get(asset);
      if (b) {
        available += b.available;
        locked += b.locked;
      }
    }
    return { available, locked };
  }

  private bal(accountId: string, asset: Asset): Balance {
    let m = this.accounts.get(accountId);
    if (!m) this.accounts.set(accountId, (m = new Map()));
    let b = m.get(asset);
    if (!b) m.set(asset, (b = { available: 0n, locked: 0n }));
    return b;
  }
}
