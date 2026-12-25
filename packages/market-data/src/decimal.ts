/**
 * Exact decimal arithmetic for prices and rates. Values are carried as bigint MICROS (six decimal
 * places): no floating point touches a price, a rate or a conversion.
 */
export const MICRO = 1_000_000n;

/** "445.171479476899" → 445171479n (rounded half up to six places). Refuses anything else. */
export function toMicros(value: string): bigint {
  const match = /^(\d{1,15})(?:\.(\d+))?$/.exec(value.trim());
  if (!match) throw new RangeError(`not a non-negative decimal: ${value}`);
  const fraction = (match[2] ?? '').padEnd(7, '0');
  const micros = BigInt(match[1]!) * MICRO + BigInt(fraction.slice(0, 6));
  return Number(fraction[6]) >= 5 ? micros + 1n : micros;
}

/** 445171479n → "445.171479". */
export function fromMicros(micros: bigint): string {
  const sign = micros < 0n ? '-' : '';
  const abs = micros < 0n ? -micros : micros;
  return `${sign}${abs / MICRO}.${String(abs % MICRO).padStart(6, '0')}`;
}

/** a × b, both in micros, rounded half up. */
export const mulMicros = (a: bigint, b: bigint): bigint => divRound(a * b, MICRO);

/** a ÷ b, both in micros, rounded half up. */
export const divMicros = (a: bigint, b: bigint): bigint => divRound(a * MICRO, b);

/** Integer division rounded half away from zero. */
export function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError('division by zero');
  const negative = n < 0n !== d < 0n;
  const [an, ad] = [n < 0n ? -n : n, d < 0n ? -d : d];
  const q = (an * 2n + ad) / (2n * ad);
  return negative ? -q : q;
}

/** Naira micros → kobo (1 naira = 100 kobo), rounded half up. */
export const microsToKobo = (micros: bigint): bigint => divRound(micros, 10_000n);
/** Kobo → naira micros. */
export const koboToMicros = (kobo: bigint): bigint => kobo * 10_000n;
