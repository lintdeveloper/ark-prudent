import type { ReactNode } from 'react';
import type { Icon } from './icons.js';
import { cx } from './cx.js';

/** The product mark: a monogram and the wordmark. Brand colour only; no status meaning. */
export function Logo({ portalName, className }: { portalName?: string; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-2.5 pl-0.5', className)}>
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-bold text-heading-sm text-static-white"
      >
        AP
      </span>
      {/* Faded out on the sidebar's rail (see AppShell); the aside clips it as it narrows. */}
      <span className="flex flex-col leading-none whitespace-nowrap transition-opacity rail:opacity-0">
        <span className="text-heading-sm text-surface-bold">ARK Prudent</span>
        {portalName ? <span className="text-label-xs-normal text-surface-subtle">{portalName}</span> : null}
      </span>
    </span>
  );
}

/**
 * The top of a list page. The page's name is already in the top bar, so here the heading is for
 * screen readers only, and what shows is the line that explains the page and its actions. Pass
 * `visible` for a page that greets rather than names (an overview).
 */
export function PageHeading({
  title,
  description,
  actions,
  eyebrow,
  visible = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
  visible?: boolean;
}) {
  if (!visible && !description && !actions && !eyebrow) return <h1 className="sr-only">{title}</h1>;
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        {eyebrow ? <div className="text-label-sm-normal text-surface-subtle">{eyebrow}</div> : null}
        <h1 className={visible ? 'text-display-lg text-surface-bold' : 'sr-only'}>{title}</h1>
        {description ? (
          <p className="max-w-2xl text-body-base-normal text-surface-subtle">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/**
 * The head of a record (a transaction, a report, an alert): a tinted band across the top of the
 * panel with the record's identifiers and state as chips, its name, a line of context, and what can
 * be done to it. It bleeds to the panel's edges, so it must be the page's first child.
 */
export function RecordHeader({
  chips,
  title,
  meta,
  actions,
  children,
}: {
  chips?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Something that belongs to the band, such as the figures or the record's tabs. */
  children?: ReactNode;
}) {
  return (
    <header className="-mx-4 -mt-4 flex flex-col gap-5 border-b border-surface-subtle bg-cream-subtle px-4 pt-5 pb-5 md:-mx-6 md:-mt-6 md:px-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-2.5">
          {chips ? <div className="flex flex-wrap items-center gap-2">{chips}</div> : null}
          <h1 className="text-display-lg text-surface-bold">{title}</h1>
          {meta ? <p className="text-body-base-normal text-surface-subtle">{meta}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

/** An identifier as a chip — "Reference: TX-ALPHA-SESAME" — with room for a copy control. */
export function IdChip({ label, value, action }: { label: string; value: ReactNode; action?: ReactNode }) {
  return (
    <span className="inline-flex h-6 max-w-full items-center overflow-hidden rounded-sm border border-surface-subtle bg-surface-subtle text-label-sm-medium text-surface-subtle shadow-xs">
      <span className="min-w-0 truncate px-2">
        {label}: <span className="text-surface-bold">{value}</span>
      </span>
      {action}
    </span>
  );
}

/**
 * A panel: a white sheet on a grey tray, with the heading on the tray. Use it around a list, a table
 * or a form — the things that belong together — and put a count and a link beside the heading
 * rather than a heading above the panel.
 */
export function Card({
  title,
  count,
  description,
  actions,
  children,
  className,
  padded = true,
  id,
}: {
  title?: ReactNode;
  count?: number;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  padded?: boolean;
  id?: string;
}) {
  return (
    <section id={id} className={cx('flex min-w-0 flex-col rounded-2xl bg-surface-subtle p-1', className)}>
      {title || actions ? (
        <header className="flex items-center justify-between gap-4 px-3 pt-2 pb-2.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            {title ? (
              <h2 className="flex items-baseline gap-2 text-label-base-semibold text-surface-bold">
                {title}
                {count !== undefined ? (
                  <span className="text-label-sm-medium text-surface-subtle tabular-nums">{count}</span>
                ) : null}
              </h2>
            ) : null}
            {description ? <p className="text-body-sm-normal text-surface-subtle">{description}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-3">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cx('min-w-0 overflow-hidden rounded-xl bg-surface-flat shadow-sm', padded && 'p-4')}>
        {children}
      </div>
    </section>
  );
}

/**
 * A list page's one panel: an optional toolbar (filters, export) on a tinted strip, then the list on
 * white. Lists and tables are not cards on cards.
 */
export function ListPanel({
  toolbar,
  children,
  label,
}: {
  toolbar?: ReactNode;
  children: ReactNode;
  label?: string;
}) {
  return (
    <section
      aria-label={label}
      className="overflow-hidden rounded-xl border border-surface-subtle bg-cream-faint shadow-xs"
    >
      {toolbar ? <div className="flex min-h-14 flex-wrap items-center gap-2 p-3">{toolbar}</div> : null}
      <div className={cx('bg-surface-flat', toolbar ? 'border-t border-surface-subtle' : null)}>
        {children}
      </div>
    </section>
  );
}

/**
 * A titled part of a page with no box of its own: the heading (and a count, and a link) above
 * whatever follows. Most of a page should be sections, with a Card only around a list or table.
 */
export function Section({
  title,
  count,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  count?: number;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('flex flex-col gap-3', className)}>
      <header className="flex items-baseline justify-between gap-4">
        <h2 className="flex items-baseline gap-2 text-heading-sm text-surface-bold">
          {title}
          {count !== undefined ? (
            <span className="text-label-sm-normal text-surface-subtle tabular-nums">{count}</span>
          ) : null}
        </h2>
        {actions ? <div className="flex shrink-0 items-center gap-3">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-1 px-5 py-6">
      <p className="text-label-base-medium text-surface-bold">{title}</p>
      {description ? <p className="max-w-md text-body-sm-normal text-surface-subtle">{description}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/**
 * The facts of a record: label and value on one row, a hairline between rows. Two columns of rows on
 * a wide panel when asked.
 */
export function SummaryList({
  items,
  columns = 1,
}: {
  items: ReadonlyArray<{ label: ReactNode; value: ReactNode }>;
  columns?: 1 | 2 | 3;
}) {
  const grid = columns === 1 ? '' : 'lg:grid-cols-2 lg:gap-x-10';
  return (
    <dl className={cx('grid grid-cols-1', grid)}>
      {items.map((item, i) => (
        <div
          key={i}
          className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] items-baseline gap-4 border-b border-surface-faint py-3 last:border-b-0 lg:[&:nth-last-child(2):nth-child(odd)]:border-b-0"
        >
          <dt className="text-body-sm-medium text-surface-muted">{item.label}</dt>
          <dd className="text-body-sm-medium break-words text-surface-bold">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A headline figure. */
export function StatTile({
  label,
  value,
  detail,
}: {
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-surface-subtle bg-surface-flat px-5 py-4">
      <span className="text-semantic-stat-label text-surface-subtle">{label}</span>
      <span className="text-semantic-stat-value text-surface-bold tabular-nums">{value}</span>
      {detail ? <span className="text-body-sm-normal text-surface-subtle">{detail}</span> : null}
    </div>
  );
}

/**
 * The figures that matter on a page, in one strip: the first is the one to read, the rest support
 * it. A white sheet on the grey tray, hairlines between, never a row of identical tiles.
 */
export function Figures({
  lead,
  items,
}: {
  lead: { label: ReactNode; value: ReactNode; detail?: ReactNode };
  items: ReadonlyArray<{ label: ReactNode; value: ReactNode; detail?: ReactNode }>;
}) {
  return (
    <div className="rounded-2xl bg-surface-subtle p-1">
      <div className="flex flex-col rounded-xl bg-surface-flat shadow-sm lg:flex-row">
        <div className="flex flex-col gap-1.5 px-5 py-4 lg:min-w-[34%]">
          <span className="text-label-sm-medium text-surface-subtle">{lead.label}</span>
          <span className="text-amount-xl text-surface-bold tabular-nums">{lead.value}</span>
          {lead.detail ? (
            <span className="text-body-sm-normal text-surface-subtle">{lead.detail}</span>
          ) : null}
        </div>
        <dl className="grid flex-1 grid-cols-2 border-t border-surface-faint sm:grid-cols-3 lg:border-t-0 lg:border-l">
          {items.map((f, i) => (
            <div
              key={i}
              className={cx(
                'flex flex-col justify-center gap-1 px-5 py-4',
                i > 0 && 'sm:border-l sm:border-surface-faint',
              )}
            >
              <dt className="text-label-sm-medium text-surface-subtle">{f.label}</dt>
              <dd className="text-amount-md text-surface-bold tabular-nums">{f.value}</dd>
              {f.detail ? <dd className="text-label-xs-normal text-surface-subtle">{f.detail}</dd> : null}
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export type TileTone = 'brand' | 'info' | 'success' | 'warning' | 'negative' | 'neutral';
const TILE: Record<TileTone, string> = {
  brand: 'bg-brand-subtle icon-brand-bold border-brand-subtle',
  info: 'bg-info-faint icon-info-bold border-info-faint',
  success: 'bg-success-faint icon-success-bold border-success-faint',
  warning: 'bg-warning-faint icon-warning-bold border-warning-faint',
  negative: 'bg-negative-faint icon-negative-bold border-negative-faint',
  neutral: 'bg-cream-subtle icon-neutral-subtle border-surface-faint',
};

/**
 * A tinted square holding an icon: the first thing in a list row or a figure, so a column of rows
 * can be scanned by kind before a word is read. The tone says what it IS (a report, an alert), or
 * how urgent; it is never the only carrier of meaning: the row's text and pill say it too.
 */
export function IconTile({
  icon: I,
  tone = 'neutral',
  size = 'md',
}: {
  icon: Icon;
  tone?: TileTone;
  size?: 'sm' | 'md' | 'lg';
}) {
  const box = { sm: 'size-7 rounded-md', md: 'size-9 rounded-lg', lg: 'size-10 rounded-xl' }[size];
  return (
    <span aria-hidden className={cx('grid shrink-0 place-items-center border', box, TILE[tone])}>
      <I size={size === 'sm' ? 15 : size === 'md' ? 18 : 20} weight="duotone" />
    </span>
  );
}

/**
 * A part-of-a-whole bar: segments laid end to end, a 2px gap between them, rounded outer ends, and
 * a legend beneath so the split never rests on colour alone. Values are plain numbers in one unit.
 */
export function Meter({
  label,
  segments,
  legend = true,
  height = 'md',
}: {
  label: string;
  segments: ReadonlyArray<{
    value: number;
    label: string;
    tone: 'brand' | 'track' | 'warning' | 'negative' | 'success';
    display?: ReactNode;
  }>;
  legend?: boolean;
  height?: 'sm' | 'md';
}) {
  const total = segments.reduce((n, s) => n + Math.max(0, s.value), 0);
  const fill = {
    brand: 'bg-brand-bold',
    track: 'bg-cream-muted',
    warning: 'bg-warning-bold',
    negative: 'bg-negative-bold',
    success: 'bg-success-bold',
  };
  const shown = segments.filter((s) => s.value > 0);
  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="img"
        aria-label={`${label}: ${segments.map((s) => `${s.label} ${total ? Math.round((s.value / total) * 100) : 0}%`).join(', ')}`}
        className={cx('flex w-full gap-0.5', height === 'sm' ? 'h-1.5' : 'h-2.5')}
      >
        {total === 0 ? (
          <span className="h-full w-full rounded-full bg-cream-muted" />
        ) : (
          shown.map((s, i) => (
            <span
              key={s.label}
              title={`${s.label}: ${Math.round((s.value / total) * 100)}%`}
              className={cx(
                'h-full min-w-1',
                fill[s.tone],
                i === 0 && 'rounded-l-full',
                i === shown.length - 1 && 'rounded-r-full',
              )}
              style={{ width: `${(s.value / total) * 100}%` }}
            />
          ))
        )}
      </div>
      {legend ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-1">
          {segments.map((s) => (
            <li key={s.label} className="flex items-center gap-1.5 text-label-xs-normal text-surface-subtle">
              <span aria-hidden className={cx('size-2 rounded-full', fill[s.tone])} />
              {s.label}
              {s.display !== undefined ? (
                <span className="text-label-xs-medium text-surface-bold tabular-nums">{s.display}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
