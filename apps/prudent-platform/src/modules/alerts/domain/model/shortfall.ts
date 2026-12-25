import type { AlertSeverity } from '@ark-prudent/contracts';

/**
 * The procurement-shortfall rule (assessment section 5, ADR-027), in exact integer arithmetic.
 * Volumes are decimal strings with up to three places, so they are compared in thousandths: no
 * floating point decides whether a deviation crosses a threshold.
 *
 * - shortfall = (expected - verified) / expected; a delivery at or above plan is no shortfall.
 * - breached when the shortfall is STRICTLY greater than the threshold ("exceeds"): exactly 10%
 *   against a 10% threshold raises nothing.
 * - high when the shortfall is at least twice the threshold OR 10 percentage points beyond it,
 *   whichever is larger (our assumption, ADR-027): doubling alone means nothing at a small threshold
 *   (twice 0 is 0). Else medium.
 */
/** The least margin beyond the threshold that is graded high: 10 percentage points. */
export const HIGH_MARGIN_BPS = 1000n;

export interface ShortfallEvaluation {
  /** The shortfall in basis points, rounded half up, never negative. For display and history. */
  shortfallBps: number;
  breached: boolean;
  /** Null when not breached. */
  severity: AlertSeverity | null;
}

export function evaluateShortfall(input: {
  expectedVolume: string;
  verifiedVolume: string;
  thresholdBps: number;
}): ShortfallEvaluation {
  const expected = thousandths(input.expectedVolume);
  const verified = thousandths(input.verifiedVolume);
  if (expected <= 0n) throw new RangeError('expected volume must be greater than zero');
  if (!Number.isInteger(input.thresholdBps) || input.thresholdBps < 0 || input.thresholdBps > 10_000)
    throw new RangeError('threshold must be 0 to 10000 basis points');

  const shortfall = expected > verified ? expected - verified : 0n;
  const scaled = shortfall * 10_000n; // shortfall in basis points, times `expected`
  const threshold = BigInt(input.thresholdBps) * expected;
  const breached = scaled > threshold;
  const thresholdBps = BigInt(input.thresholdBps);
  const highBps =
    2n * thresholdBps > thresholdBps + HIGH_MARGIN_BPS ? 2n * thresholdBps : thresholdBps + HIGH_MARGIN_BPS;
  const severity = !breached ? null : scaled >= highBps * expected ? 'high' : 'medium';
  const shortfallBps = Number((scaled * 2n + expected) / (2n * expected));
  return { shortfallBps, breached, severity };
}

/** "80" / "80.5" / "80.125" → 80000n / 80500n / 80125n. Refuses anything else. */
export function thousandths(value: string): bigint {
  const match = /^(\d{1,15})(?:\.(\d{1,3}))?$/.exec(value);
  if (!match) throw new RangeError(`not a volume: ${value}`);
  return BigInt(match[1]!) * 1000n + BigInt((match[2] ?? '').padEnd(3, '0'));
}
