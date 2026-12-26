import { PASSWORD_RULES } from '@ark-prudent/contracts';

/** What each code in an auth page's `?error=` means, in words a person can act on. */
export const AUTH_ERRORS: Record<string, { title: string; body?: string }> = {
  invalid_credentials: { title: 'That email and password do not match.', body: 'Check both and try again.' },
  missing_fields: { title: 'Fill in every field.' },
  rate_limited: { title: 'Too many attempts.', body: 'Wait a minute, then try again.' },
  unavailable: { title: 'The service is not responding.', body: 'Try again in a moment.' },
  origin: { title: 'This form must be sent from this site.', body: 'Reload the page and try again.' },
  wrong_portal: {
    title: 'This account belongs to a different portal.',
    body: 'You have been signed out here. Use the portal link in your invitation email.',
  },
  session_expired: { title: 'Your session has ended.', body: 'Sign in again to continue.' },
  membership_inactive: {
    title: 'Your access has been suspended.',
    body: 'Contact your organisation’s administrator or Prudent to restore it.',
  },
  invalid_email: { title: 'Enter a valid email address.' },
  password_too_short: { title: `Use at least ${PASSWORD_RULES.min} characters.` },
  password_too_long: { title: `Use at most ${PASSWORD_RULES.max} characters.` },
  password_mismatch: { title: 'The two passwords do not match.' },
  link_unavailable: {
    title: 'This link can no longer be used.',
    body: 'It has been used already, has expired or was withdrawn. Ask for a new one.',
  },
};

export const AUTH_NOTICES: Record<string, { title: string; body?: string }> = {
  signed_out: { title: 'You have signed out.' },
  password_reset: { title: 'Your password has been changed.', body: 'Sign in with the new password.' },
  sent: {
    title: 'Check your email.',
    body: 'If an account exists for that address, we have sent a link to reset its password. It works once.',
  },
};

export function pick<T>(table: Record<string, T>, code: unknown): T | undefined {
  return typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined;
}
