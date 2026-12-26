/**
 * The sample book's "today", so overdue, freshness and the dates a form suggests read the same on
 * every run. Lives here rather than in the data source because screens use it too, and a screen
 * may not reach into the sample book (see the import rules in eslint.config.mjs). Replaced by the
 * server's clock when the portals move to the API.
 */
export const DEMO_TODAY = '2026-12-26';
