import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Tx } from '@ark-prudent/database';
import type { PlatformConfig } from '../../../config/config';
import type { Member } from '../../organizations/domain/membership';
import { AlertEmailNotifier } from './alert-email-notifier';

const mocks = vi.hoisted(() => ({ readAlerts: vi.fn() }));
vi.mock('../infrastructure/persistence/alert-read', () => ({ readAlerts: mocks.readAlerts }));

const TENANT = '018f4be0-0000-7000-8000-000000000100';
const ALERT = '018f4be0-0000-7000-8000-000000000a01';
const PRUDENT = '018f4be0-0000-7000-8000-000000000001';
const INVESTOR_A = '018f4be0-0000-7000-8000-000000000002';
const INVESTOR_B = '018f4be0-0000-7000-8000-000000000003';
const SUSPENDED = '018f4be0-0000-7000-8000-000000000004';
const TYPES: Record<string, string | null> = {
  [PRUDENT]: 'prudent',
  [INVESTOR_A]: 'investor',
  [INVESTOR_B]: 'investor',
  [SUSPENDED]: null,
};
const config = {
  PORTAL_URL_ADMIN: 'https://admin.example.com/',
  PORTAL_URL_INVESTOR: 'https://investor.example.com',
  PORTAL_URL_INVESTEE: 'https://investee.example.com',
} as PlatformConfig;

const person = (n: number, org: string) => ({
  userId: `018f4be0-0000-7000-8000-00000000010${n}`,
  organizationId: org,
  email: `p${n}@example.com`,
  displayName: `Person ${n}`,
});

/** A transaction double that answers by SQL text and remembers the organization scope it was given. */
function fakeTx(subscribers: ReturnType<typeof person>[], acting: string | null = PRUDENT) {
  let org = acting ?? '';
  const scopes: string[] = [];
  const events: { type: string; payload: Record<string, unknown> }[] = [];
  const tx = {
    $queryRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('prudent_alert_email_subscribers')) return Promise.resolve(subscribers);
      if (sql.includes("current_setting('app.organization_id'")) return Promise.resolve([{ acting }]);
      if (sql.includes("set_config('app.organization_id'")) {
        org = values[0] as string;
        scopes.push(org);
        return Promise.resolve([]);
      }
      if (sql.includes('prudent_current_org_type')) return Promise.resolve([{ type: TYPES[org] ?? null }]);
      throw new Error(`unexpected query: ${sql}`);
    }),
    $executeRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      if (!strings.join('?').includes('INSERT INTO outbox_events')) throw new Error('unexpected write');
      const envelope = JSON.parse(values[4] as string) as { type: string; payload: Record<string, unknown> };
      events.push({ type: envelope.type, payload: envelope.payload });
      return Promise.resolve(1);
    }),
  };
  return { tx: tx as unknown as Tx, scopes, events, current: () => org };
}

const visibleTo = (...orgs: string[]) =>
  mocks.readAlerts.mockImplementation((_tx: Tx, member: Member) =>
    Promise.resolve(
      orgs.includes(member.organization.id)
        ? [
            {
              id: ALERT,
              rule: 'procurement_shortfall',
              severity: 'high',
              transactionReference: 'TX-ALPHA-SESAME',
              raisedAt: '2026-12-27T09:00:00.000Z',
            },
          ]
        : [],
    ),
  );

describe('AlertEmailNotifier (ADR-041)', () => {
  beforeEach(() => {
    mocks.readAlerts.mockReset();
  });
  const notifier = new AlertEmailNotifier(config);

  it('queues nothing, and leaves the scope alone, when nobody opted in', async () => {
    const { tx, scopes, events } = fakeTx([]);
    expect(await notifier.alertRaised(tx, TENANT, ALERT)).toBe(0);
    expect(scopes).toEqual([]);
    expect(events).toEqual([]);
    expect(mocks.readAlerts).not.toHaveBeenCalled();
  });

  it('emails only the opted-in people whose organization can read the alert, one event each', async () => {
    visibleTo(PRUDENT, INVESTOR_A);
    const people = [person(1, PRUDENT), person(2, INVESTOR_A), person(3, INVESTOR_A), person(4, INVESTOR_B)];
    const { tx, events } = fakeTx([...people, person(5, SUSPENDED)]);
    expect(await notifier.alertRaised(tx, TENANT, ALERT)).toBe(3);
    expect(events.map((e) => [e.type, e.payload.to])).toEqual([
      ['alert.email_requested', 'p1@example.com'],
      ['alert.email_requested', 'p2@example.com'],
      ['alert.email_requested', 'p3@example.com'],
    ]);
    // Each reader is the organization itself, read through the same query the API's GET uses.
    const calls = mocks.readAlerts.mock.calls as [Tx, Member, { id: string }][];
    expect(calls.map(([, m, f]) => [m.organization, f])).toEqual([
      [expect.objectContaining({ id: PRUDENT, type: 'prudent' }), { id: ALERT }],
      [expect.objectContaining({ id: INVESTOR_A, type: 'investor' }), { id: ALERT }],
      [expect.objectContaining({ id: INVESTOR_B, type: 'investor' }), { id: ALERT }],
    ]);
  });

  it("links the alert on each recipient's own portal, with nothing beyond the rule, severity and reference", async () => {
    visibleTo(PRUDENT, INVESTOR_A);
    const { tx, events } = fakeTx([person(1, PRUDENT), person(2, INVESTOR_A)]);
    await notifier.alertRaised(tx, TENANT, ALERT);
    expect(events[0]!.payload).toEqual({
      to: 'p1@example.com',
      displayName: 'Person 1',
      alertId: ALERT,
      rule: 'procurement_shortfall',
      severity: 'high',
      transactionReference: 'TX-ALPHA-SESAME',
      raisedAt: '2026-12-27T09:00:00.000Z',
      alertLink: `https://admin.example.com/alerts/${ALERT}`,
      settingsLink: 'https://admin.example.com/notifications',
    });
    expect(events[1]!.payload.alertLink).toBe(`https://investor.example.com/alerts/${ALERT}`);
  });

  it('never asks a suspended organization: it reads nothing, so it is skipped before the alert is read', async () => {
    visibleTo(SUSPENDED);
    const { tx, events } = fakeTx([person(5, SUSPENDED)]);
    expect(await notifier.alertRaised(tx, TENANT, ALERT)).toBe(0);
    expect(events).toEqual([]);
    expect(mocks.readAlerts).not.toHaveBeenCalled();
  });

  it("restores the raiser's organization scope afterwards, so the rest of its transaction is unchanged", async () => {
    visibleTo(INVESTOR_A);
    const { tx, scopes, current } = fakeTx([person(2, INVESTOR_A), person(4, INVESTOR_B)]);
    await notifier.alertRaised(tx, TENANT, ALERT);
    expect(scopes).toEqual([INVESTOR_A, INVESTOR_B, PRUDENT]);
    expect(current()).toBe(PRUDENT);
  });
});
