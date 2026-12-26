import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MembershipSchema } from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleId,
  sampleUserEmail,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * Managing people (ADR-032), end to end: a Prudent administrator suspends a person, who loses access
 * on their very next request and is signed out everywhere; reactivates them; changes a role, which
 * the person's next request reflects; and ends a membership for good. Nobody manages their own.
 */
const PORT = 3205;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
let api: Started;
const client = apiClient(API);
const call = (key: SampleUserKey, path: string, init: RequestInit = {}) => client.as(T, key, path, init);
const post = (key: SampleUserKey, path: string, body?: unknown) =>
  call(key, path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const membershipOf = (key: SampleUserKey) => sampleId(T, `membership:${key}`);
const sessionsOf = async (key: SampleUserKey) =>
  Number(
    (
      await owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM auth_session s JOIN users u ON u.external_id::uuid = s.user_id
         WHERE u.id = ${sampleId(T, `user:${key}`)}::uuid`
    )[0]!.n,
  );

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-members-${T.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-members-secret-0123456789abcdefghijklmnopq',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('managing people', () => {
  it('suspends a person, who loses access at once and everywhere, then reactivates them', async () => {
    expect((await call('investor-a', '/v1/me')).status).toBe(200);
    expect(await sessionsOf('investor-a')).toBe(1);

    const suspended = await post('prudent-admin', `/v1/memberships/${membershipOf('investor-a')}/suspend`, {
      reason: 'Investor A asked us to pause this login',
    });
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    expect(MembershipSchema.parse(suspended.body)).toMatchObject({
      status: 'suspended',
      statusReason: 'Investor A asked us to pause this login',
      statusChangedAt: expect.any(String) as unknown,
    });

    // The session they held is gone, and signing in again is refused as a wrong password is, with
    // no session row written (ADR-036).
    expect(await sessionsOf('investor-a')).toBe(0);
    expect((await call('investor-a', '/v1/me')).status).toBe(401);
    client.forget(sampleUserEmail(T, 'investor-a'));
    await expect(call('investor-a', '/v1/transactions')).rejects.toThrow(/401 .*invalid_credentials/);
    expect(await sessionsOf('investor-a')).toBe(0);

    const back = await post('prudent-admin', `/v1/memberships/${membershipOf('investor-a')}/reactivate`, {
      reason: 'Confirmed with Investor A',
    });
    expect(back.status).toBe(200);
    client.forget(sampleUserEmail(T, 'investor-a'));
    expect((await call('investor-a', '/v1/transactions')).status).toBe(200);
  });

  it("changes a role, which the person's next request carries", async () => {
    const changed = await call('prudent-admin', `/v1/memberships/${membershipOf('prudent-analyst')}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'prudent_verifier', reason: 'Moving to review' }),
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect((changed.body as { role: string }).role).toBe('prudent_verifier');
    expect(((await call('prudent-analyst', '/v1/me')).body as { role: string }).role).toBe(
      'prudent_verifier',
    );

    // A role from another kind of organization is refused.
    const wrong = await call('prudent-admin', `/v1/memberships/${membershipOf('investor-b')}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'prudent_admin', reason: 'r' }),
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.fields?.map((f) => f.field)).toEqual(['role']);
  });

  it('ends a membership for good', async () => {
    expect((await call('horizon-user', '/v1/me')).status).toBe(200);
    const ended = await post('prudent-admin', `/v1/memberships/${membershipOf('horizon-user')}/end`, {
      reason: 'Left Horizon Trading',
    });
    expect(ended.status).toBe(200);
    expect(MembershipSchema.parse(ended.body)).toMatchObject({
      status: 'ended',
      effectiveTo: expect.any(String) as unknown,
    });
    const again = await post('prudent-admin', `/v1/memberships/${membershipOf('horizon-user')}/reactivate`, {
      reason: 'r',
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('membership_ended');
    // Not built (ADR-032): the person cannot be invited back under the same email; their login and
    // user record remain, so the invitation is refused.
    const invite = await post('prudent-admin', '/v1/invitations', {
      email: sampleUserEmail(T, 'horizon-user'),
      displayName: 'Returning user',
      organizationId: sampleId(T, 'org:horizon'),
      role: 'investee',
    });
    expect(invite.status, JSON.stringify(invite.body)).toBe(409);
    expect(invite.body.code).toBe('already_member');
    // Their session is revoked, and signing in again is refused exactly as a wrong password is
    // (ADR-036): nothing tells a caller that the account exists but has ended.
    expect((await call('horizon-user', '/v1/transactions')).status).toBe(401);
    client.forget(sampleUserEmail(T, 'horizon-user'));
    await expect(call('horizon-user', '/v1/transactions')).rejects.toThrow(/401 .*invalid_credentials/);
  });

  it('is done only by an administrator, never to themselves, and is audited', async () => {
    const analyst = await post('prudent-verifier', `/v1/memberships/${membershipOf('alpha-user')}/suspend`, {
      reason: 'r',
    });
    expect(analyst.status).toBe(403);
    const self = await post('prudent-admin', `/v1/memberships/${membershipOf('prudent-admin')}/suspend`, {
      reason: 'r',
    });
    expect(self.status).toBe(409);
    expect(self.body.code).toBe('membership_self_change');
    const unknown = await post('prudent-admin', `/v1/memberships/${randomUUID()}/suspend`, { reason: 'r' });
    expect(unknown.status).toBe(404);
    const noReason = await post('prudent-admin', `/v1/memberships/${membershipOf('alpha-user')}/suspend`, {});
    expect(noReason.status).toBe(400);

    const events = await owner.$queryRaw<{ event_type: string; reason: string }[]>`
      SELECT event_type, payload->>'reason' AS reason FROM audit_events
       WHERE tenant_id = ${T}::uuid AND event_type LIKE 'membership.%' ORDER BY seq`;
    expect(events.map((e) => e.event_type)).toEqual([
      'membership.suspended',
      'membership.reactivated',
      'membership.role_changed',
      'membership.ended',
    ]);
    expect(events[0]!.reason).toBe('Investor A asked us to pause this login');
  });

  it('settles two administrators demoting each other at once: one wins, the other is the last (review fix)', async () => {
    // A second administrator, so each can demote the other.
    const role = (key: SampleUserKey, as: SampleUserKey, to: string) =>
      call(as, `/v1/memberships/${membershipOf(key)}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: to, reason: 'Rota change' }),
      });
    expect((await role('prudent-verifier', 'prudent-admin', 'prudent_admin')).status).toBe(200);
    for (let round = 0; round < 5; round++) {
      const [a, b] = await Promise.all([
        role('prudent-verifier', 'prudent-admin', 'prudent_verifier'),
        role('prudent-admin', 'prudent-verifier', 'prudent_analyst'),
      ]);
      // Never a 500 from a deadlock. One demotion succeeds. The other is refused: by the last-admin
      // rule if it reached the database, or because its caller had already stopped being an
      // administrator when its request was checked.
      const loser = [a, b].find((r) => r.status !== 200)!;
      expect(
        [a, b].filter((r) => r.status === 200),
        JSON.stringify([a.body, b.body]),
      ).toHaveLength(1);
      expect([403, 409]).toContain(loser.status);
      expect(['forbidden', 'membership_last_admin']).toContain(loser.body.code);
      const [count] = await owner.$queryRaw<{ admins: bigint }[]>`
        SELECT count(*) AS admins FROM organization_memberships
         WHERE tenant_id = ${T}::uuid AND role = 'prudent_admin' AND status = 'active'`;
      expect(Number(count!.admins)).toBe(1);
      // Put the loser back, by whoever is still the administrator.
      if (a.status === 200)
        expect((await role('prudent-verifier', 'prudent-admin', 'prudent_admin')).status).toBe(200);
      else expect((await role('prudent-admin', 'prudent-verifier', 'prudent_admin')).status).toBe(200);
    }
    expect((await role('prudent-verifier', 'prudent-admin', 'prudent_verifier')).status).toBe(200);
  });
});
