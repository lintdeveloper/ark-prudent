/**
 * The theme every portal sets on <html>. Values are case-sensitive and must match the token package
 * (`Light`, `Teal`). Teal is Prudent's accent: it carries brand meaning only, never status.
 */
export const PORTAL_THEME_ATTRIBUTES = {
  'data-theme': 'Light',
  'data-neutral': 'Neutral',
  'data-accent': 'Teal',
  'data-radius': 'default',
  'data-font': 'preset-5',
} as const;
