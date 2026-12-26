import { cx, Notice } from '@ark-prudent/ui';
import type { ReactNode } from 'react';
import { ACTION_NOTICES, actionErrorMessage } from '../actions/messages.js';
import { pick } from '../lib/pick.js';
import type { SearchParams } from './format.js';
import { one } from './format.js';
import { FOCUS } from './styles.js';

/** An inline link inside text: dark, underlined, so it reads as a link without shouting. */
export function TextLink({ href, rel, children }: { href: string; rel?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      rel={rel}
      className={cx('rounded-sm text-surface-bold underline underline-offset-4 hover:text-brand-bold', FOCUS)}
    >
      {children}
    </a>
  );
}

/**
 * A record reference: TX-ALPHA-SESAME, PMR-2026-0004. Medium weight and dark, so it reads as an
 * identifier, not as prose. No tabular figures: Inter's `tnum` widens the hyphen too, which spread
 * every reference out ("TX - ALPHA - SESAME"). (A monospaced face was tried: it made every
 * reference look like code.)
 */
export function Ref({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('text-label-sm-medium text-surface-bold', className)}>{children}</span>;
}

/** A row that is a link as a whole: hover and focus mark the row, not just its first word. */
export function RowLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={cx(
        'group block transition-colors hover:bg-surface-flat-hover focus-visible:bg-surface-flat-hover',
        FOCUS,
        'focus-visible:ring-inset',
        className,
      )}
    >
      {children}
    </a>
  );
}

/** The notice or error an action redirected back with, in this page's words. */
export async function ActionMessages({ searchParams }: { searchParams: SearchParams }) {
  const q = await searchParams;
  const notice = pick(ACTION_NOTICES, one(q.notice));
  const code = one(q.error);
  const error = code ? actionErrorMessage(code) : undefined;
  return (
    <>
      {notice ? <Notice tone="success" title={notice} /> : null}
      {error ? <Notice tone="negative" title={error} /> : null}
    </>
  );
}

/**
 * Tabs that are plain links (?tab=…), so each view has a URL and works without JavaScript. Inside a
 * RecordHeader (`inBand`) they sit on the band's bottom edge, so the current tab's underline meets it.
 */
export function Tabs({
  base,
  current,
  tabs,
  inBand = false,
}: {
  base: string;
  current: string;
  tabs: { value: string; label: string; count?: number }[];
  inBand?: boolean;
}) {
  return (
    <nav
      aria-label="Sections"
      className={cx('flex gap-6 overflow-x-auto', inBand ? '-mb-5' : '-mb-px border-b border-surface-subtle')}
    >
      {tabs.map((t) => {
        const active = t.value === current;
        return (
          <a
            key={t.value}
            href={t.value === tabs[0]!.value ? base : `${base}?tab=${t.value}`}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'flex h-11 shrink-0 items-center gap-1.5 border-b-2 text-label-base-medium',
              FOCUS,
              active
                ? 'border-brand-bold text-surface-bold'
                : 'border-transparent text-surface-subtle hover:text-surface-bold',
            )}
          >
            {t.label}
            {t.count ? (
              <span className="rounded-md bg-surface-flat px-1.5 text-label-xs-medium text-surface-subtle tabular-nums shadow-xs">
                {t.count}
              </span>
            ) : null}
          </a>
        );
      })}
    </nav>
  );
}

// ── status words ─────────────────────────────────────────────────────────────────────────────────

export function ProgressBar({
  pct,
  tone = 'brand',
  label,
  thin = false,
}: {
  pct: number;
  tone?: 'brand' | 'negative' | 'success' | 'warning';
  label: string;
  thin?: boolean;
}) {
  const fill = {
    negative: 'bg-negative-bold',
    success: 'bg-success-bold',
    warning: 'bg-warning-bold',
    brand: 'bg-brand-bold',
  }[tone];
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cx('w-full overflow-hidden rounded-full bg-surface-subtle', thin ? 'h-1' : 'h-1.5')}
    >
      <div
        className={cx('h-full rounded-full', fill)}
        style={{ width: `${Math.max(pct > 0 ? 2 : 0, Math.min(100, pct))}%` }}
      />
    </div>
  );
}
