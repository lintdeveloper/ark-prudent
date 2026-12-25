import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrudentApiError, createPrudentApi, createPrudentClient } from '@ark-prudent/api-client';
import { InvitationPreviewSchema, InvitationSchema, MeSchema, SessionSchema } from '@ark-prudent/contracts';
import { createDatabaseClient, sampleOrgId, sampleUserEmail, seedSampleData } from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, apiClient, runPasswordHash } from './session';
import { linkIn, startSmtpSink } from './smtp-sink';

/**
 * Authentication, invitations and password reset (ADR-013, ADR-018), end to end: the BUILT API and
 * worker as processes, a real database, and real email captured by an SMTP sink. Links are clicked
 * from the email the worker actually sent.
 */
const PORT = 3196;
const LIMITED_PORT = 3197;
const API = `http://127.0.0.1:${PORT}`;
const LIMITED = `http://127.0.0.1:${LIMITED_PORT}`;
const PORTAL_KEY = 'e2e-portal-key-0123456789abcdefghijklmnop';
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
/** A second tenant, to prove nothing about it is revealed to T's administrators. */
const T2 = randomUUID();
const client = apiClient(API);
const ADMIN = () => sampleUserEmail(T, 'prudent-admin');
const apiEnv = (port: number, over: Record<string, string> = {}) => ({
  APP_ENV: 'test',
  LOG_LEVEL: 'warn',
  PORT: String(port),
  DATABASE_URL: process.env.DATABASE_URL,
  AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
  AUTH_SECRET: 'e2e-auth-secret-0123456789abcdefghijklmnopqrstuv',
  PORTAL_URL_ADMIN: 'https://admin.e2e.test',
  PORTAL_URL_INVESTOR: 'https://investor.e2e.test',
  PORTAL_URL_INVESTEE: 'https://investee.e2e.test',
  PORTAL_KEYS: PORTAL_KEY,
  AUTH_RATE_LIMIT_PER_IP: '10000',
  ...over,
});

let api: Started;
let limited: Started;
let worker: Started;
let sink: Awaited<ReturnType<typeof startSmtpSink>>;

const post = (path: string, body: unknown, bearer?: string, headers: Record<string, string> = {}) =>
  client.send(path, { method: 'POST', body: JSON.stringify(body), headers }, bearer);
const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
const sessionRowToken = (bearer: string) => bearer.split('.')[0]!;
const invite = async (over: Record<string, string> = {}) =>
  post(
    '/v1/invitations',
    {
      email: `invitee.${randomUUID().slice(0, 8)}@x.test`,
      displayName: 'Nkechi Obi',
      organizationId: sampleOrgId(T, 'investor-a'),
      role: 'investor',
      ...over,
    },
    await client.signIn(ADMIN()),
  );

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-auth-${T.slice(0, 8)}`, { passwordHash });
  await seedSampleData(owner, T2, `e2e-auth-${T2.slice(0, 8)}`, { passwordHash });
  sink = await startSmtpSink();
  api = startProcess('apps/prudent-platform/dist/main.js', apiEnv(PORT));
  limited = startProcess(
    'apps/prudent-platform/dist/main.js',
    // Logs at info so a test can read the request log it writes.
    apiEnv(LIMITED_PORT, { AUTH_RATE_LIMIT_PER_IP: '3', LOG_LEVEL: 'info' }),
  );
  worker = startProcess('apps/prudent-worker/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.WORKER_DATABASE_URL,
    OUTBOX_POLL_INTERVAL_MS: '200',
    WORKER_ID: 'e2e-auth-worker',
    WORKER_HEARTBEAT_FILE: `/tmp/prudent-e2e-auth-${T}.heartbeat`,
    SMTP_URL: sink.url,
    MAIL_FROM: 'Ark Prudent <no-reply@e2e.test>',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
  await waitFor(httpOk(`${LIMITED}/health/live`), 'rate-limited API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  expect(await limited.stop()).toBe(0);
  expect(await worker.stop()).toBe(0);
  await sink.close();
  await owner.$disconnect();
});

describe('sessions', () => {
  it('signs in with email and password, reads /v1/me, and sign-out ends the session at once', async () => {
    const res = await post('/v1/auth/sign-in', {
      email: ` ${ADMIN().toUpperCase()} `,
      password: RUN_PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(res.envelope).toMatchObject({ status: true, message: 'Signed in' });
    expect(res.headers.get('cache-control')).toBe('no-store'); // a session token is never cached
    const session = SessionSchema.parse(res.body);
    expect(session.user).toEqual({ email: ADMIN(), displayName: 'Prudent Administrator' });
    const me = await client.send('/v1/me', {}, session.token);
    expect(MeSchema.parse(me.body)).toMatchObject({
      role: 'prudent_admin',
      organization: { type: 'prudent' },
    });
    expect((await post('/v1/auth/sign-out', {}, session.token)).status).toBe(200);
    const after = await client.send('/v1/me', {}, session.token);
    expect([after.status, after.body.code]).toEqual([401, 'unauthenticated']);
  });

  it('answers a wrong password and an unknown email identically', async () => {
    const wrong = await post('/v1/auth/sign-in', { email: ADMIN(), password: 'not-the-password-1' });
    const unknown = await post('/v1/auth/sign-in', {
      email: `nobody.${randomUUID()}@x.test`,
      password: 'whatever-pass-1',
    });
    for (const r of [wrong, unknown]) {
      expect(r.status).toBe(401);
      expect({ ...r.body, requestId: undefined }).toEqual({
        status: false,
        message: 'Email or password is incorrect.',
        code: 'invalid_credentials',
        requestId: undefined,
      });
    }
  });

  it('refuses a token that is unsigned, or signed by someone else', async () => {
    const real = await client.signIn(sampleUserEmail(T, 'investor-a'));
    for (const forged of [
      sessionRowToken(real),
      `${sessionRowToken(real)}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`,
    ]) {
      expect((await client.send('/v1/me', {}, forged)).status).toBe(401);
    }
  });

  it('ends an idle session, and ends any session at its absolute limit even while in use', async () => {
    const idle = (
      await post('/v1/auth/sign-in', { email: sampleUserEmail(T, 'investor-b'), password: RUN_PASSWORD })
    ).body.token as string;
    await owner.$executeRaw`UPDATE auth_session SET expires_at = now() - interval '1 second' WHERE token = ${sessionRowToken(idle)}`;
    expect((await client.send('/v1/me', {}, idle)).status).toBe(401);

    const old = (
      await post('/v1/auth/sign-in', { email: sampleUserEmail(T, 'alpha-user'), password: RUN_PASSWORD })
    ).body.token as string;
    expect((await client.send('/v1/me', {}, old)).status).toBe(200);
    await owner.$executeRaw`UPDATE auth_session SET created_at = now() - interval '8 hours 1 minute' WHERE token = ${sessionRowToken(old)}`;
    expect((await client.send('/v1/me', {}, old)).status).toBe(401);
    const left = await owner.$queryRaw<
      unknown[]
    >`SELECT 1 FROM auth_session WHERE token = ${sessionRowToken(old)}`;
    expect(left).toHaveLength(0); // revoked, not merely refused
  });
});

describe('invitations', () => {
  it('invite → email → set password → signed in as a member of the right organization', async () => {
    const created = await invite();
    expect(created.status).toBe(201);
    const inv = InvitationSchema.parse(created.body);
    expect(inv).toMatchObject({ status: 'pending', role: 'investor', organization: { name: 'Investor A' } });

    const mail = await sink.waitFor(inv.email);
    const link = linkIn(mail);
    expect(link.startsWith('https://investor.e2e.test/invite?token=')).toBe(true);
    await waitFor(async () => {
      const [row] = await owner.$queryRaw<{ link: string | null }[]>`
        SELECT envelope->'payload'->>'link' AS link FROM outbox_events
         WHERE event_type = 'invitation.email_requested' AND envelope->'payload'->>'to' = ${inv.email}`;
      return row !== undefined && row.link === null;
    }, 'the worker to remove the link from the stored event');

    const preview = await post('/v1/invitations/lookup', { token: tokenOf(link) });
    expect(InvitationPreviewSchema.parse(preview.body)).toMatchObject({
      email: inv.email,
      organization: { name: 'Investor A' },
    });

    const password = `pw-${randomUUID()}`;
    const accepted = await post('/v1/invitations/accept', { token: tokenOf(link), password });
    expect(accepted.status).toBe(200);
    const me = await client.send('/v1/me', {}, SessionSchema.parse(accepted.body).token);
    expect(MeSchema.parse(me.body)).toMatchObject({
      user: { displayName: 'Nkechi Obi' },
      role: 'investor',
      organization: { id: sampleOrgId(T, 'investor-a') },
    });
    expect((await post('/v1/auth/sign-in', { email: inv.email, password })).status).toBe(200);
    const listed = await client.send('/v1/invitations?status=accepted', {}, await client.signIn(ADMIN()));
    expect(listed.items.map((i) => i.id)).toContain(inv.id);
    const audit = await owner.$queryRaw<{ event_type: string }[]>`
      SELECT event_type FROM audit_events WHERE tenant_id = ${T}::uuid AND payload->>'invitationId' = ${inv.id} ORDER BY seq`;
    expect(audit.map((a) => a.event_type)).toEqual(['invitation.created', 'invitation.accepted']);
  });

  it('lets exactly one of two simultaneous accepts through, and creates one account', async () => {
    const inv = InvitationSchema.parse((await invite()).body);
    const token = tokenOf(linkIn(await sink.waitFor(inv.email)));
    const results = await Promise.all([
      post('/v1/invitations/accept', { token, password: `pw-${randomUUID()}` }),
      post('/v1/invitations/accept', { token, password: `pw-${randomUUID()}` }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
    const [counts] = await owner.$queryRaw<{ logins: bigint; users: bigint; memberships: bigint }[]>`
      SELECT (SELECT count(*) FROM auth_user WHERE email = ${inv.email}) AS logins,
             (SELECT count(*) FROM users WHERE email = ${inv.email}) AS users,
             (SELECT count(*) FROM organization_memberships m JOIN users u ON u.id = m.user_id WHERE u.email = ${inv.email}) AS memberships`;
    expect([counts!.logins, counts!.users, counts!.memberships].map(Number)).toEqual([1, 1, 1]);
  });

  it('a resend kills the old link; a revoke kills the link and cannot be repeated', async () => {
    const admin = await client.signIn(ADMIN());
    const inv = InvitationSchema.parse((await invite()).body);
    const first = tokenOf(linkIn(await sink.waitFor(inv.email)));
    expect((await post(`/v1/invitations/${inv.id}/resend`, {}, admin)).status).toBe(200);
    await waitFor(
      async () => sink.mails.filter((m) => m.to.includes(inv.email)).length === 2,
      'the second email',
    );
    const second = tokenOf(linkIn(sink.mails.filter((m) => m.to.includes(inv.email))[1]!));
    expect(second).not.toBe(first);
    const stale = await post('/v1/invitations/lookup', { token: first });
    expect([stale.status, stale.body.code]).toEqual([410, 'invitation_unavailable']);
    expect((await post('/v1/invitations/lookup', { token: second })).status).toBe(200);

    expect((await post(`/v1/invitations/${inv.id}/revoke`, {}, admin)).body.status).toBe('revoked');
    expect((await post('/v1/invitations/lookup', { token: second })).status).toBe(410);
    const again = await post(`/v1/invitations/${inv.id}/revoke`, {}, admin);
    expect([again.status, again.body.code]).toEqual([409, 'invitation_not_pending']);
  });

  it('refuses to ACCEPT a revoked invitation, and creates no account (S1/session-20)', async () => {
    const admin = await client.signIn(ADMIN());
    const inv = InvitationSchema.parse((await invite()).body);
    const token = tokenOf(linkIn(await sink.waitFor(inv.email)));
    expect((await post(`/v1/invitations/${inv.id}/revoke`, {}, admin)).status).toBe(200);
    const accepted = await post('/v1/invitations/accept', { token, password: `p-${randomUUID()}` });
    expect([accepted.status, accepted.body.code]).toEqual([410, 'invitation_unavailable']);
    const users = await owner.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM auth_user WHERE email = ${inv.email}`;
    expect(users[0]?.n).toBe(0n);
  });

  it('refuses invitations from non-admins, roles that do not fit, and people who already have an account', async () => {
    const asInvestor = await post(
      '/v1/invitations',
      { email: 'x@x.test', displayName: 'X', organizationId: sampleOrgId(T, 'investor-a'), role: 'investor' },
      await client.signIn(sampleUserEmail(T, 'investor-a')),
    );
    expect([asInvestor.status, asInvestor.body.code]).toEqual([403, 'forbidden']);
    const analyst = await post(
      '/v1/invitations',
      { email: 'y@x.test', displayName: 'Y', organizationId: sampleOrgId(T, 'investor-a'), role: 'investor' },
      await client.signIn(sampleUserEmail(T, 'prudent-analyst')),
    );
    expect(analyst.status).toBe(403);
    const wrongRole = await invite({ role: 'prudent_admin' });
    expect([wrongRole.status, wrongRole.body.code]).toEqual([422, 'role_mismatch_type']);
    const existing = await invite({ email: sampleUserEmail(T, 'investor-b') });
    expect([existing.status, existing.body.code]).toEqual([409, 'already_member']);
  });

  it('several admins inviting one person at the same moment: one invitation, the rest 409, no 500', async () => {
    const email = `race.${randomUUID().slice(0, 8)}@x.test`;
    // One session, so both requests leave together: signing in per request (Argon2) staggers them, and
    // the second would only ever meet the first's committed row.
    const admin = await client.signIn(ADMIN());
    const body = {
      email,
      displayName: 'Race',
      organizationId: sampleOrgId(T, 'investor-a'),
      role: 'investor',
    };
    // Six at once, so some certainly overlap inside the database rather than one after another.
    const replies = await Promise.all(Array.from({ length: 6 }, () => post('/v1/invitations', body, admin)));
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(replies.filter((r) => r.status === 409).every((r) => r.body.code === 'invitation_pending')).toBe(
      true,
    );
    const [row] = await owner.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM invitations WHERE tenant_id = ${T}::uuid AND email = ${email}`;
    expect(row?.n).toBe(1n);
  });

  it('does not reveal to this tenant that an email has an account in another tenant', async () => {
    const elsewhere = sampleUserEmail(T2, 'investor-b');
    const created = await invite({ email: elsewhere });
    expect(created.status).toBe(201); // the same answer as for any new email
    // The person holding the link (the owner of the email) is the one told, at acceptance.
    const link = linkIn(await sink.waitFor(elsewhere));
    const accepted = await post('/v1/invitations/accept', {
      token: tokenOf(link),
      password: 'a-new-password-1',
    });
    expect([accepted.status, accepted.body.code]).toEqual([409, 'already_member']);
    expect(accepted.body.message).toContain('already has an account');
    // Nothing changed: the invitation is still pending and no second login exists.
    const [count] = await owner.$queryRaw<{ logins: bigint }[]>`
      SELECT count(*) AS logins FROM auth_user WHERE email = ${elsewhere}`;
    expect(count?.logins).toBe(1n);
    const listed = await client.send('/v1/invitations?status=pending', {}, await client.signIn(ADMIN()));
    expect(listed.items.map((i) => i.email)).toContain(elsewhere);
  });
});

describe('password reset', () => {
  it('emails a link to the right portal, ends every session, and the link works once', async () => {
    const email = sampleUserEmail(T, 'horizon-user');
    const before = await client.signIn(email);
    expect((await client.send('/v1/me', {}, before)).status).toBe(200);

    const unknown = await post('/v1/auth/password-reset', { email: `nobody.${randomUUID()}@x.test` });
    const known = await post('/v1/auth/password-reset', { email });
    expect(known.status).toBe(200);
    expect(unknown.envelope).toEqual(known.envelope); // does not reveal which emails have accounts

    const link = linkIn(await sink.waitFor(email));
    expect(link.startsWith('https://investee.e2e.test/reset?token=')).toBe(true);
    const newPassword = `new-${randomUUID()}`;
    expect(
      (await post('/v1/auth/password-reset/confirm', { token: tokenOf(link), password: newPassword })).status,
    ).toBe(200);

    expect((await client.send('/v1/me', {}, before)).status).toBe(401);
    expect((await post('/v1/auth/sign-in', { email, password: RUN_PASSWORD })).status).toBe(401);
    expect((await post('/v1/auth/sign-in', { email, password: newPassword })).status).toBe(200);
    const reused = await post('/v1/auth/password-reset/confirm', {
      token: tokenOf(link),
      password: `x-${randomUUID()}`,
    });
    expect([reused.status, reused.body.code]).toEqual([410, 'reset_link_unavailable']);
  });
});

describe('password reset, raced (S1/session-20)', () => {
  it('two simultaneous confirms of one link: exactly one password wins', async () => {
    const email = sampleUserEmail(T2, 'alpha-user');
    expect((await post('/v1/auth/password-reset', { email })).status).toBe(200);
    const token = tokenOf(linkIn(await sink.waitFor(email)));
    const passwords = [`race-a-${randomUUID()}`, `race-b-${randomUUID()}`];
    const results = await Promise.all(
      passwords.map((password) => post('/v1/auth/password-reset/confirm', { token, password })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
    const winner = passwords[results.findIndex((r) => r.status === 200)]!;
    const loser = passwords.find((p) => p !== winner)!;
    expect((await post('/v1/auth/sign-in', { email, password: winner })).status).toBe(200);
    expect((await post('/v1/auth/sign-in', { email, password: loser })).status).toBe(401);
  });
});

describe('a suspended user (S1/session-20)', () => {
  it('loses access at once, whatever their membership says', async () => {
    const email = sampleUserEmail(T2, 'horizon-user');
    const token = await client.signIn(email);
    expect((await client.send('/v1/me', {}, token)).status).toBe(200);
    // No route suspends a user (memberships are suspended instead); this is the backstop for one
    // suspended directly, read on every request.
    await owner.$executeRaw`UPDATE users SET status = 'suspended' WHERE tenant_id = ${T2}::uuid AND email = ${email}`;
    const after = await client.send('/v1/me', {}, token);
    expect([after.status, after.body.code]).toEqual([403, 'membership_inactive']);
    await owner.$executeRaw`UPDATE users SET status = 'active' WHERE tenant_id = ${T2}::uuid AND email = ${email}`;
  });
});

describe('rate limits', () => {
  const signIn = (headers: Record<string, string> = {}) =>
    fetch(`${LIMITED}/v1/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ email: `nobody.${randomUUID()}@x.test`, password: 'whatever-pass-1' }),
    });

  it('limits sign-in per client IP with 429 and Retry-After', async () => {
    // Sent as a portal server (holding a key) for a fresh user IP, so this test owns its bucket. The
    // buckets live in the database, so a limit holds across every API instance.
    const user = {
      'x-portal-key': PORTAL_KEY,
      'x-forwarded-for': `102.88.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
    };
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await signIn(user)).status);
    expect(statuses).toEqual([401, 401, 401, 429]);
    const limitedRes = await signIn(user);
    expect(limitedRes.status).toBe(429);
    expect(Number(limitedRes.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await limitedRes.json()).toMatchObject({ code: 'too_many_requests', retryable: true });
  });

  it('does not let a caller without a portal key pick its own bucket with x-forwarded-for', async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await signIn({ 'x-forwarded-for': `10.9.${i}.${i}` })).status);
    expect(statuses[3]).toBe(429); // all four were counted against the connection address
  });

  it('believes x-forwarded-for from a portal server holding a key, so users are limited separately', async () => {
    const res = await signIn({
      'x-portal-key': PORTAL_KEY,
      'x-forwarded-for': `102.89.${Math.floor(Math.random() * 250)}.7`,
    });
    expect(res.status).toBe(401);
  });

  it('through the typed client, a portal server gets each user their own bucket (S1/session-20)', async () => {
    let ip = '';
    const api = createPrudentApi(
      createPrudentClient({ baseUrl: LIMITED, portalKey: PORTAL_KEY, getClientIp: () => ip }),
    );
    const attempt = () =>
      api.auth.signIn({ email: `nobody.${randomUUID()}@x.test`, password: 'not-their-password' }).then(
        () => 200,
        (e: unknown) => (e instanceof PrudentApiError ? e.status : 0),
      );
    ip = `102.90.${Math.floor(Math.random() * 250)}.1`;
    const first = [];
    for (let i = 0; i < 4; i++) first.push(await attempt());
    expect(first).toEqual([401, 401, 401, 429]);
    // Another user of the same portal server is not held back by the first one's failures.
    ip = `102.90.${Math.floor(Math.random() * 250)}.2`;
    expect(await attempt()).toBe(401);
  });

  it('limits every other public route per client IP too: reset, confirm, invitation lookup and accept (S1/session-20)', async () => {
    // A fresh email per reset request, so the per-EMAIL limit (3 an hour) cannot be what refuses.
    const routes: [string, () => object][] = [
      ['/v1/auth/password-reset', () => ({ email: `nobody.${randomUUID()}@x.test` })],
      ['/v1/auth/password-reset/confirm', () => ({ token: 'a'.repeat(32), password: 'whatever-pass-1' })],
      ['/v1/invitations/lookup', () => ({ token: 'b'.repeat(43) })],
      ['/v1/invitations/accept', () => ({ token: 'c'.repeat(43), password: 'whatever-pass-1' })],
    ];
    for (const [path, body] of routes) {
      const from = {
        'x-portal-key': PORTAL_KEY,
        'x-forwarded-for': `102.91.${Math.floor(Math.random() * 250)}.3`,
      };
      const statuses = [];
      for (let i = 0; i < 4; i++)
        statuses.push(
          (
            await fetch(`${LIMITED}${path}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json', ...from },
              body: JSON.stringify(body()),
            })
          ).status,
        );
      expect(statuses.slice(0, 3).includes(429), path).toBe(false);
      expect(statuses[3], path).toBe(429);
    }
  });

  it('limits guessing one account from many addresses', async () => {
    const email = sampleUserEmail(T, 'meridian-user');
    const statuses = [];
    for (let i = 0; i < 11; i++)
      statuses.push(
        (
          await post('/v1/auth/sign-in', { email, password: `wrong-guess-${i}xx` }, undefined, {
            'x-portal-key': PORTAL_KEY,
            'x-forwarded-for': `41.58.0.${i}`,
          })
        ).status,
      );
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('limits guessing one account with a parallel burst: ten answered, the rest refused (S1/session-20)', async () => {
    // The limit used to be checked, then counted only after the password was verified, so every
    // request in flight passed the check: thirty parallel guesses were all answered.
    const email = sampleUserEmail(T2, 'meridian-user'); // signed in by no other test
    const statuses = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        post('/v1/auth/sign-in', { email, password: `burst-guess-${i}xx` }, undefined, {
          'x-portal-key': PORTAL_KEY,
          'x-forwarded-for': `41.60.0.${i}`,
        }).then((r) => r.status),
      ),
    );
    expect(statuses.filter((s) => s === 401)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(20);
    // The owner waits out the backoff too, exactly as after ten sequential failures.
    expect((await post('/v1/auth/sign-in', { email, password: RUN_PASSWORD })).status).toBe(429);
  });

  it('never limits correct sign-ins, and a correct password clears the failures before it', async () => {
    const email = sampleUserEmail(T, 'alpha-user');
    const from = (i: number) => ({ 'x-portal-key': PORTAL_KEY, 'x-forwarded-for': `41.59.0.${i}` });
    const attempt = async (password: string, i: number) =>
      (await post('/v1/auth/sign-in', { email, password }, undefined, from(i))).status;
    const ok = [];
    for (let i = 0; i < 12; i++) ok.push(await attempt(RUN_PASSWORD, i));
    expect(ok).toEqual(Array(12).fill(200));
    const before = [];
    for (let i = 0; i < 9; i++) before.push(await attempt(`wrong-guess-${i}xx`, i));
    expect(before).toEqual(Array(9).fill(401));
    expect(await attempt(RUN_PASSWORD, 20)).toBe(200);
    // Cleared: ten more failures are each answered, not refused.
    const after = [];
    for (let i = 0; i < 10; i++) after.push(await attempt(`wrong-again-${i}xx`, i));
    expect(after).toEqual(Array(10).fill(401));
  });

  it('never writes a credential header to the request log', async () => {
    const requestId = `e2e-redact-${randomUUID().slice(0, 8)}`;
    const res = await fetch(`${LIMITED}/v1/me`, {
      headers: {
        'x-request-id': requestId,
        'x-portal-key': PORTAL_KEY,
        authorization: 'Bearer secret-session-token-0123456789.signature',
      },
    });
    expect(res.status).toBe(401);
    await waitFor(async () => limited.output().includes(requestId), 'the request log line');
    const line = limited
      .output()
      .split('\n')
      .find((l) => l.includes(requestId))!;
    expect(line).toContain('[redacted]');
    expect(line).not.toContain(PORTAL_KEY);
    expect(line).not.toContain('secret-session-token');
  });
});
