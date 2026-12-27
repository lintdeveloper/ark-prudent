import { describe, expect, it } from 'vitest';
import { buildAlertEmail, buildEmail } from './email-messages';

const base = { to: 'ada@example.com', displayName: 'Ada <b>', expiresAt: '2026-12-27T09:00:00.000Z' };

describe('buildEmail', () => {
  it('builds an invitation with the link, and escapes names in the HTML', () => {
    const m = buildEmail('invitation.email_requested', {
      ...base,
      link: 'https://investor.example.com/invite?token=abc',
      organizationName: 'Investor A',
      invitedBy: 'Prudent Administrator',
    });
    expect(m.subject).toBe('You have been invited to Ark Prudent');
    expect(m.text).toContain('https://investor.example.com/invite?token=abc');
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

describe('buildAlertEmail (ADR-041)', () => {
  const alert = {
    to: 'ada@example.com',
    displayName: 'Ada <b>',
    alertId: '018f4be0-0000-7000-8000-000000000001',
    rule: 'procurement_shortfall' as const,
    severity: 'high' as const,
    transactionReference: 'TX-ALPHA-SESAME',
    raisedAt: '2026-12-27T09:00:00.000Z',
    alertLink: 'https://investor.example.com/alerts/018f4be0-0000-7000-8000-000000000001',
    settingsLink: 'https://investor.example.com/notifications',
  };

  it('names the rule, severity and transaction, links the alert and the opt-out, and escapes the HTML', () => {
    const m = buildAlertEmail(alert);
    expect(m.to).toBe('ada@example.com');
    expect(m.subject).toBe('Risk alert (high) on TX-ALPHA-SESAME');
    expect(m.text).toContain('high-severity risk alert (procurement shortfall)');
    expect(m.text).toContain('27 Dec 2026, 10:00 WAT');
    expect(m.text).toContain(alert.alertLink);
    expect(m.text).toContain(alert.settingsLink);
    expect(m.html).toContain('Ada &lt;b&gt;');
    expect(m.html).not.toContain('<b>');
  });

  it('carries nothing the payload does not: no amounts, volumes or prices can reach the email', () => {
    const m = buildAlertEmail({ ...alert, rule: 'manual' });
    expect(m.text).toContain('raised by Prudent');
    expect(`${m.subject}${m.text}${m.html}`).not.toMatch(/₦|NGN|kobo|tonne|\d+ ?t\b|%/);
  });
});
