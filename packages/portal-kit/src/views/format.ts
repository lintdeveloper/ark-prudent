/**
 * The building blocks every portal's pages are made of. Read-only: what a person may DO is passed
 * in by the page (an `actions` slot), so the same transaction looks the same to Prudent, the
 * investor and the investee, and only the controls differ.
 *
 * House rules, so the screens read as one product rather than a stack of defaults:
 * - a state is the same outlined pill everywhere, in a record's heading and in a list row, and a
 *   negative or warning state carries an icon too, so it never rests on colour alone;
 * - references (TX-…, PMR-…, RCPT-…) are dark with tabular figures, and the whole row is the link;
 *   teal is for actions and the current place, not for every link;
 * - a list page is one panel (ListPanel) with its filters in a toolbar; a record opens with a tinted
 *   band (RecordHeader) carrying its identifiers, state, figures and tabs;
 * - summaries show money at a glance (₦130m, exact on hover); tables and records show it exact;
 * - a panel (Card) wraps a list, a table or a form, never a single sentence.
 */

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "26 Dec 2026", from an ISO date, without the server's timezone shifting the day. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** A source timestamp shown in Nigeria time, with the timezone made explicit. */
export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const formatted = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Africa/Lagos',
  }).format(date);
  return `${formatted} WAT`;
}

/** "26 Dec", for dates inside the current year's lists. */
export function shortDate(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

export const pctOf = (part: string, whole: string) =>
  Number(whole) > 0 ? Math.round((Number(part) / Number(whole)) * 100) : 0;

// ── lists ────────────────────────────────────────────────────────────────────────────────────────

/** A file size as a person reads it: 812 B, 14 KB, 2.4 MB. Decimal units, as file managers show. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
