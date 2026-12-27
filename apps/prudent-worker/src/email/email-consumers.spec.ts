import { describe, expect, it, vi } from 'vitest';
import type { EventEnvelope } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { emailConsumers } from './email-consumers';

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: '018f4be0-0000-7000-8000-0000000000aa',
  type,
  schemaVersion: 1,
  tenantId: '018f4be0-0000-7000-8000-0000000000bb',
  occurredAt: '2026-12-27T09:00:00.000Z',
  correlationId: 'c',
  payload,
});

const alertPayload = {
  to: 'ada@example.com',
  displayName: 'Ada',
  alertId: '018f4be0-0000-7000-8000-000000000001',
  rule: 'manual',
  severity: 'medium',
  transactionReference: 'TX-ALPHA-SESAME',
  raisedAt: '2026-12-27T09:00:00.000Z',
  alertLink: 'https://admin.example.com/alerts/018f4be0-0000-7000-8000-000000000001',
  settingsLink: 'https://admin.example.com/notifications',
};

describe('emailConsumers', () => {
  it('routes alert.email_requested to its own consumer, under a stable inbox name (ADR-041)', async () => {
    const send = vi.fn(() => Promise.resolve());
    const consumers = emailConsumers({ send });
    const alert = consumers.filter((c) => c.eventType === 'alert.email_requested');
    expect(alert.map((c) => c.name)).toEqual(['email:alert.email_requested']);
    const tx = { $executeRaw: vi.fn() } as unknown as Tx;
    await alert[0]!.handle(envelope('alert.email_requested', alertPayload), tx);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'ada@example.com' }));
    // The alert link is not a credential: the stored event keeps it.
    expect((tx as unknown as { $executeRaw: ReturnType<typeof vi.fn> }).$executeRaw).not.toHaveBeenCalled();
  });

  it('refuses a recipient that is not exactly one address: nodemailer would send "a, b" to both', async () => {
    const send = vi.fn(() => Promise.resolve());
    const [alert] = emailConsumers({ send }).filter((c) => c.eventType === 'alert.email_requested');
    for (const to of [
      'ada@example.com, eve@example.net',
      'ada@example.com\nBcc: eve@example.net',
      'not-an-address',
    ])
      await expect(
        alert!.handle(envelope('alert.email_requested', { ...alertPayload, to }), {} as Tx),
      ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a payload that is not an alert email, so nothing half-formed is sent', async () => {
    const send = vi.fn(() => Promise.resolve());
    const [alert] = emailConsumers({ send }).filter((c) => c.eventType === 'alert.email_requested');
    await expect(
      alert!.handle(envelope('alert.email_requested', { ...alertPayload, alertLink: undefined }), {} as Tx),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps one consumer per invitation and reset type', () => {
    const names = emailConsumers({ send: vi.fn() }).map((c) => c.name);
    expect(names).toEqual([
      'email:invitation.email_requested',
      'email:password_reset.email_requested',
      'email:alert.email_requested',
    ]);
  });
});
