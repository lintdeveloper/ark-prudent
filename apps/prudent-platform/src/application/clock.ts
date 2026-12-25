/** What "today" is for due dates and freshness: the UTC calendar date, YYYY-MM-DD. */
export const todayUtc = (): string => new Date().toISOString().slice(0, 10);
