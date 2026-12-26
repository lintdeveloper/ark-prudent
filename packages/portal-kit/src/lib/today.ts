/**
 * Today's date in Lagos, as an ISO date (YYYY-MM-DD): the business's calendar, not the server's.
 * A server in UTC would otherwise show yesterday's date from 23:00 to midnight Lagos time, and a
 * repayment received at 23:30 would default to the wrong day. Pages are rendered per request, so
 * this is read on every one.
 */
export function today(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
