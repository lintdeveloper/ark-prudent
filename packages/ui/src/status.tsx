import { IconAlertCircle, IconCheckCircle, IconInfo, IconWarning } from './icons.js';
import type { ReactNode } from 'react';
import { cx } from './cx.js';

export type Tone = 'success' | 'warning' | 'negative' | 'info' | 'neutral' | 'brand';

// A faint fill on a hairline: soft enough to sit in every row of a table.
const PILL: Record<Tone, string> = {
  success: 'border-surface-subtle bg-success-faint text-success-subtle',
  warning: 'border-surface-subtle bg-warning-faint text-warning-subtle',
  negative: 'border-surface-subtle bg-negative-faint text-negative-subtle',
  info: 'border-surface-subtle bg-info-faint text-info-subtle',
  neutral: 'border-neutral-subtle bg-neutral-faint text-surface-subtle',
  brand: 'border-brand-subtle bg-brand-subtle text-brand-bold',
};

// Negative and warning states carry an icon too, so the state never rests on colour alone.
const PILL_ICON: Partial<Record<Tone, { icon: typeof IconWarning; className: string }>> = {
  negative: { icon: IconWarning, className: 'icon-negative-subtle' },
  warning: { icon: IconAlertCircle, className: 'icon-warning-subtle' },
};

/** A state with its word: colour is never the only signal. */
export function StatusPill({
  tone,
  children,
  className,
  icon = true,
}: {
  tone: Tone;
  children: ReactNode;
  className?: string;
  icon?: boolean;
}) {
  const mark = icon ? PILL_ICON[tone] : undefined;
  const Icon = mark?.icon;
  return (
    <span
      className={cx(
        'inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border px-2 text-label-sm-medium whitespace-nowrap shadow-xs',
        PILL[tone],
        className,
      )}
    >
      {Icon ? <Icon size={14} weight="fill" aria-hidden className={mark.className} /> : null}
      {children}
    </span>
  );
}

/** A state in a list row. The same pill as a record's heading, so a state looks one way everywhere. */
export const StatusText = StatusPill;

const NOTICE: Record<
  Exclude<Tone, 'brand' | 'neutral'>,
  { box: string; icon: typeof IconInfo; iconClass: string }
> = {
  success: {
    box: 'border-success-muted bg-success-faint',
    icon: IconCheckCircle,
    iconClass: 'icon-success-bold',
  },
  warning: {
    box: 'border-warning-muted bg-warning-faint',
    icon: IconWarning,
    iconClass: 'icon-warning-bold',
  },
  negative: {
    box: 'border-negative-muted bg-negative-faint',
    icon: IconAlertCircle,
    iconClass: 'icon-negative-bold',
  },
  info: { box: 'border-info-muted bg-info-faint', icon: IconInfo, iconClass: 'icon-info-bold' },
};

/** A message about the page or the last action. Negative notices are announced (role="alert"). */
export function Notice({
  tone,
  title,
  children,
  className,
}: {
  tone: keyof typeof NOTICE;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const style = NOTICE[tone];
  const Icon = style.icon;
  return (
    <div
      role={tone === 'negative' ? 'alert' : 'status'}
      className={cx('flex gap-3 rounded-lg border px-4 py-3', style.box, className)}
    >
      <Icon size={20} className={cx('mt-0.5 shrink-0', style.iconClass)} aria-hidden />
      <div className="flex min-w-0 flex-col gap-0.5">
        {title ? <p className="text-label-base-medium text-surface-bold">{title}</p> : null}
        {children ? <div className="text-body-sm-normal text-surface-subtle">{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * The environment, in the top bar of every non-production portal, so a screenshot can never be
 * mistaken for live data.
 */
export function EnvironmentBadge({ environment }: { environment: string }) {
  if (environment === 'production') return null;
  return (
    <span
      data-testid="environment-badge"
      className="shrink-0 rounded-full border border-surface-subtle bg-brand-subtle px-3 py-1 text-heading-xs whitespace-nowrap text-brand-bold uppercase shadow-sm"
    >
      {environment}
    </span>
  );
}
