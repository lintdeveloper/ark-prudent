import { describe, expect, it } from 'vitest';
import { buildEmail } from './email-messages';

const base = { to: 'ada@example.com', displayName: 'Ada <b>', expiresAt: '2026-12-27T09:00:00.000Z' };

describe('buildEmail', () => {
  it('builds an invitation with the link, and escapes names in the HTML', () => {
    const m = buildEmail('invitation.email_requested', {
      ...base,
      link: 'https://investor.example.com/invitation?token=abc',
      organizationName: 'Investor A',
      invitedBy: 'Prudent Administrator',
    });
    expect(m.subject).toBe('You have been invited to Ark Prudent');
    expect(m.text).toContain('https://investor.example.com/invitation?token=abc');
    expect(m.text).toContain('27 Dec 2026, 10:00 WAT');
    expect(m.html).toContain('Ada &lt;b&gt;');
    expect(m.html).not.toContain('<b>');
  });

  it('builds a password reset that says it signs you out everywhere', () => {
    const m = buildEmail('password_reset.email_requested', {
      ...base,
      link: 'https://admin.example.com/reset?token=x',
    });
    expect(m.text).toContain('signs you out everywhere');
  });

  it('refuses to send without a link, so a redelivered event never mails an empty message', () => {
    expect(() => buildEmail('invitation.email_requested', base)).toThrow(/no link/);
  });
});
