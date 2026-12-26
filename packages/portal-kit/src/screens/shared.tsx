import { cx } from '@ark-prudent/ui';
import type { formActions } from '../actions/form-actions.js';

/**
 * The screens, shared by the three portals. Each takes the portal it is rendered in and, where it
 * offers controls, the server actions the portal exported (`'use server'` modules live in each app,
 * so Next's Origin check runs on every one). What a person can do is decided by who they are:
 * the actions refuse anything else with the same codes the API uses, and the screens avoid
 * OFFERING what would be refused.
 */

export type ActionFn = (form: FormData) => Promise<void>;

export type PortalActions = Partial<Record<keyof ReturnType<typeof formActions>, ActionFn>>;

export type IdParams = Promise<{ id: string }>;

export const MORE =
  'rounded-sm text-label-sm-medium text-brand-bold underline-offset-4 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-brand';

/**
 * A list's filters, as a segmented control of links (?status=…) with counts, so a filtered list has
 * a URL and works without JavaScript. It sits in the list's toolbar.
 */
export function Filters({
  base,
  current,
  items,
}: {
  base: string;
  current: string | undefined;
  items: { value?: string; label: string; count: number }[];
}) {
  return (
    <nav
      aria-label="Filter"
      className="inline-flex max-w-full overflow-x-auto rounded-lg border border-surface-subtle bg-surface-flat p-0.5 shadow-xs"
    >
      {items.map((t) => {
        const active = t.value === current;
        return (
          <a
            key={t.label}
            href={t.value ? `${base}?status=${t.value}` : base}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-label-sm-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-brand',
              active
                ? 'bg-surface-subtle text-surface-bold shadow-xs'
                : 'text-surface-subtle hover:text-surface-bold',
            )}
          >
            {t.label}
            <span className={cx('tabular-nums', active ? 'text-surface-subtle' : 'text-surface-muted')}>
              {t.count}
            </span>
          </a>
        );
      })}
    </nav>
  );
}

/** The quiet count at the start of a list's toolbar: "3 transactions". */
export function ListCount({ n, word }: { n: number; word: string }) {
  return <span className="px-1 text-label-base-medium text-surface-subtle">{plural(n, word)}</span>;
}

export const repaidPct = (repaid: string, deployed: string) =>
  Number(deployed) > 0 ? Math.round((Number(repaid) / Number(deployed)) * 100) : 0;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

// ── overview, per audience ───────────────────────────────────────────────────────────────────────
