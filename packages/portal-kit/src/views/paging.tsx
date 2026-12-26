import { cx } from '@ark-prudent/ui';
import { TextLink } from './primitives.js';

/**
 * On-screen paging for the portals' lists (ARK-27). The data layer follows the API's cursor to the
 * end, so a list is always complete and a filter's count is always true; the screen then shows it
 * a page at a time. `?page=` is the only state, so a page has a URL, works without JavaScript, and
 * a filter link (which carries no `page`) starts again at the first page.
 */
export const PER_PAGE = 25;

export type Paged<T> = {
  items: T[];
  page: number;
  pages: number;
  /** 1-based position of the first and last item shown; 0 and 0 for an empty list. */
  from: number;
  to: number;
  total: number;
};

/** The page asked for, clamped to the pages there are: a stale or hand-typed `?page=` never shows nothing. */
export function paginate<T>(all: readonly T[], asked: string | undefined, per = PER_PAGE): Paged<T> {
  const total = all.length;
  const pages = Math.max(1, Math.ceil(total / per));
  const n = asked && /^\d{1,6}$/.test(asked) ? Number(asked) : 1;
  const page = Math.min(Math.max(n, 1), pages);
  const start = (page - 1) * per;
  const items = all.slice(start, start + per);
  return { items, page, pages, from: items.length ? start + 1 : 0, to: start + items.length, total };
}

/** The URL of one page of a list, keeping its other query values; page 1 carries no `page`. */
export function pageHref(base: string, query: Record<string, string | undefined>, page: number): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && k !== 'page') q.set(k, v);
  if (page > 1) q.set('page', String(page));
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

/** "Showing 26–50 of 73" with Previous and Next, under a list. Nothing when the list fits on one page. */
export function Pager<T>({
  base,
  query = {},
  paged,
  edge = true,
}: {
  base: string;
  query?: Record<string, string | undefined>;
  paged: Paged<T>;
  /** A rule above it, when it follows a list in the same panel. */
  edge?: boolean;
}) {
  if (paged.pages <= 1) return null;
  return (
    <nav
      aria-label="Pages"
      className={cx(
        'flex items-center justify-between gap-3 px-5 py-3.5',
        edge ? 'border-t border-surface-faint' : null,
      )}
    >
      <span className="text-body-sm-normal text-surface-subtle tabular-nums">
        Showing {paged.from}–{paged.to} of {paged.total}
      </span>
      <span className="flex items-center gap-4">
        {paged.page > 1 ? (
          <TextLink href={pageHref(base, query, paged.page - 1)} rel="prev">
            Previous
          </TextLink>
        ) : null}
        <span className="text-body-sm-normal text-surface-subtle tabular-nums">
          Page {paged.page} of {paged.pages}
        </span>
        {paged.page < paged.pages ? (
          <TextLink href={pageHref(base, query, paged.page + 1)} rel="next">
            Next
          </TextLink>
        ) : null}
      </span>
    </nav>
  );
}
