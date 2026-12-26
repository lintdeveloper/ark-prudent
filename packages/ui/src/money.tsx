import { cx } from './cx.js';

const SIZES = {
  xs: 'text-amount-xs',
  sm: 'text-amount-sm',
  md: 'text-amount-md',
  lg: 'text-amount-lg',
  xl: 'text-amount-xl',
} as const;

/**
 * An amount in MINOR units (kobo), as the API sends it: a string of digits, never a float. The
 * decimal point is placed and the thousands grouped on the string, so nothing is ever rounded.
 * "123456789" → "1,234,567.89".
 */
export function formatMinorUnits(amount: string, exponent = 2): string {
  const negative = amount.startsWith('-');
  const digits = amount.replace(/^[-+]/, '').replace(/^0+(?=\d)/, '');
  const padded = digits.padStart(exponent + 1, '0');
  const whole = padded.slice(0, padded.length - exponent).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = exponent > 0 ? `.${padded.slice(padded.length - exponent)}` : '';
  return `${negative ? '-' : ''}${whole}${fraction}`;
}

const SYMBOLS: Record<string, string> = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' };

export function formatMoney(amount: string, currency: string): string {
  const symbol = SYMBOLS[currency];
  return symbol ? `${symbol}${formatMinorUnits(amount)}` : `${currency} ${formatMinorUnits(amount)}`;
}

/**
 * A summary figure: "₦130m", "₦1.18m", "₦850k". For headlines and lists where the reader wants
 * scale, not kobo; the exact amount stays in the tooltip and on the record's own page. Computed on
 * the digit string with integer arithmetic, so a large amount is never rounded through a float.
 */
export function formatCompact(amount: string, currency: string): string {
  const negative = amount.startsWith('-');
  const kobo = BigInt(amount.replace(/^[-+]/, '') || '0');
  const whole = kobo / 100n;
  const symbol = SYMBOLS[currency] ?? `${currency} `;
  const scale = (unit: bigint, suffix: string) => {
    // Rounded half-up: two decimals below 100 (1.18m, 12.5m), one at 100 and above (103.8m);
    // trailing zeros dropped (130m, not 130.0m).
    const places = whole / unit >= 100n ? 1 : 2;
    const factor = 10n ** BigInt(places);
    const rounded = (whole * factor * 2n + unit) / (unit * 2n);
    const int = rounded / factor;
    const frac = (rounded % factor).toString().padStart(places, '0').replace(/0+$/, '');
    return `${int}${frac ? `.${frac}` : ''}${suffix}`;
  };
  const body =
    // Each threshold is where the smaller unit would round up to "1000" (₦999,960 is ₦1m, not ₦1000k).
    whole >= 999_995_000n
      ? scale(1_000_000_000n, 'bn')
      : whole >= 999_950n
        ? scale(1_000_000n, 'm')
        : whole >= 1_000n
          ? scale(1_000n, 'k')
          : whole.toString();
  return `${negative ? '-' : ''}${symbol}${body}`;
}

export function MoneyText({
  amount,
  currency,
  size = 'md',
  compact = false,
  className,
}: {
  /** Minor units (kobo), as a string of digits. */
  amount: string;
  currency: string;
  size?: keyof typeof SIZES;
  /** Show "₦130m" instead of "₦130,000,000.00"; the exact amount is in the tooltip. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx(SIZES[size], 'tabular-nums whitespace-nowrap', className)}
      title={formatMoney(amount, currency)}
    >
      {compact ? formatCompact(amount, currency) : formatMoney(amount, currency)}
    </span>
  );
}
