/**
 * Money never touches floating point. Amounts are bigint "minor units" with a
 * fixed scale per asset: 1.2345 BTC at scale 4 is 12345n.
 */

export class DecimalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecimalError';
  }
}

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;

/** "65000.5" at scale 2 -> 6500050n. Rejects negatives, exponents and extra decimals. */
export function parseUnits(value: string, scale: number, field = 'value'): bigint {
  const m = DECIMAL_RE.exec(value.trim());
  if (!m) throw new DecimalError(`${field} must be a positive decimal string, got "${value}"`);
  const [, int, frac = ''] = m;
  if (frac.length > scale) throw new DecimalError(`${field} allows at most ${scale} decimal places, got "${value}"`);
  return BigInt(int + frac.padEnd(scale, '0'));
}

/** 6500050n at scale 2 -> "65000.50". */
export function formatUnits(value: bigint, scale: number): string {
  const neg = value < 0n;
  const s = (neg ? -value : value).toString().padStart(scale + 1, '0');
  const out = scale === 0 ? s : `${s.slice(0, -scale)}.${s.slice(-scale)}`;
  return neg ? `-${out}` : out;
}

export const minBig = (a: bigint, b: bigint) => (a < b ? a : b);
