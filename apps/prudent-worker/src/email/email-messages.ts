import { EMAIL_EVENT_TYPES, type EmailRequestedPayload } from '@ark-prudent/contracts';

export type EmailMessage = { to: string; subject: string; text: string; html: string };

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lagos',
  }) + ' WAT';

/** Plain text first, with a minimal HTML twin; every interpolated value is escaped in the HTML. */
export function buildEmail(eventType: string, p: EmailRequestedPayload): EmailMessage {
  if (!p.link) throw new Error(`${eventType} has no link; it was sent already or was never queued with one`);
  if (eventType === EMAIL_EVENT_TYPES.invitation) {
    const intro = `${p.invitedBy ?? 'Prudent'} has invited you to ${p.organizationName ?? 'Ark Prudent'} on Ark Prudent.`;
    return {
      to: p.to,
      subject: 'You have been invited to Ark Prudent',
      text: `Hello ${p.displayName},\n\n${intro}\n\nSet your password to get started:\n${p.link}\n\nThis link works once and expires ${when(p.expiresAt)}. If you did not expect this invitation, you can ignore this email.\n`,
      html: `<p>Hello ${escape(p.displayName)},</p><p>${escape(intro)}</p><p><a href="${escape(p.link)}">Set your password</a></p><p>This link works once and expires ${escape(when(p.expiresAt))}. If you did not expect this invitation, you can ignore this email.</p>`,
    };
  }
  if (eventType === EMAIL_EVENT_TYPES.passwordReset) {
    return {
      to: p.to,
      subject: 'Reset your Ark Prudent password',
      text: `Hello ${p.displayName},\n\nSomeone asked to reset the password for this account. To choose a new one:\n${p.link}\n\nThis link works once and expires ${when(p.expiresAt)}. Resetting signs you out everywhere. If it was not you, ignore this email: your password has not changed.\n`,
      html: `<p>Hello ${escape(p.displayName)},</p><p>Someone asked to reset the password for this account.</p><p><a href="${escape(p.link)}">Choose a new password</a></p><p>This link works once and expires ${escape(when(p.expiresAt))}. Resetting signs you out everywhere. If it was not you, ignore this email: your password has not changed.</p>`,
    };
  }
  throw new Error(`no email template for ${eventType}`);
}
