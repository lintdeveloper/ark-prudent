import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabaseClient,
  sampleAuthUserId,
  sampleId,
  sampleOrgId,
  sampleUserEmail,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, apiClient, createLogin, runPasswordHash } from './session';
import { linkIn, startSmtpSink } from './smtp-sink';

/**
 * S1/session-21, Workstreams C, D and E, through the BUILT API and worker: who may hold a session or
 * receive a reset link as their person, membership and organization change, and how reset requests
 * are limited when someone other than the owner is sending them.
 *
 * Absence ("no link was created") is never asserted on a timer: each test first waits for the API's
 * own log line saying the link was withheld, then checks the database and the mailbox.
 */
const PORT = 3214;
const LIMITED_PORT = 3215;
const API = `http://127.0.0.1:${PORT}`;
const LIMITED = `http://127.0.0.1:${LIMITED_PORT}`;
const PORTAL_KEY = 'e2e-lifecycle-portal-key-0123456789abcdefghij';
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
const client = apiClient(API);
const apiEnv = (port: number, over: Record<string, string> = {}) => ({
  APP_ENV: 'test',
  LOG_LEVEL: 'info',
  PORT: String(port),
  DATABASE_URL: process.env.DATABASE_URL,
  AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
  AUTH_SECRET: 'e2e-lifecycle-secret-0123456789abcdefghijklmnop',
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

const email = (key: Parameters<typeof sampleUserEmail>[1]) => sampleUserEmail(T, key);
const login = (key: string) => sampleAuthUserId(T, key);
/** From a portal server: the end user's IP is believed only with a portal key. */
const from = (ip: string) => ({ 'x-portal-key': PORTAL_KEY, 'x-forwarded-for': ip });
const post = (path: string, body: unknown, headers: Record<string, string> = {}, base = API) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }).then(async (r) => ({
    status: r.status,
    headers: r.headers,
    body: (await r.json()) as Record<string, unknown>,
  }));
const signIn = (address: string, password = RUN_PASSWORD) =>
  post('/v1/auth/sign-in', { email: address, password });
const reset = (address: string, ip = `198.51.100.${Math.floor(Math.random() * 250) + 1}`, base = API) =>
  post('/v1/auth/password-reset', { email: address }, from(ip), base);
const admin = (path: string, body: unknown) =>
  client.as(T, 'prudent-admin', path, { method: 'POST', body: JSON.stringify(body) });
const me = (bearer: string) => client.send('/v1/me', {}, bearer);
const liveLinks = async (authUserId: string) =>
  Number(
    (
      await owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM auth_verification WHERE value = ${authUserId} AND expires_at > now()`
    )[0]!.n,
  );
const mailsTo = (address: string) => sink.mails.filter((m) => m.to.includes(address)).length;
/** Wait until the API has logged `message` for `authUserId` at least `times` times. */
async function logged(message: string, authUserId: string, times = 1): Promise<void> {
  const count = () =>
    api
      .output()
      .split('\n')
      .filter((l) => l.includes(message) && l.includes(authUserId)).length;
  await waitFor(async () => count() >= times, `"${message}" ×${times} for ${authUserId}`);
}
/** Both answers the same to the caller: status and envelope, request id aside. */
const same = (a: { status: number; body: Record<string, unknown> }, b: typeof a) =>
  expect({ ...a.body, requestId: undefined, status: a.status }).toEqual({
    ...b.body,
    requestId: undefined,
    status: b.status,
  });

beforeAll(async () => {
  await seedSampleData(owner, T, `e2e-lifecycle-${T.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
  sink = await startSmtpSink();
  api = startProcess('apps/prudent-platform/dist/main.js', apiEnv(PORT));
  limited = startProcess(
    'apps/prudent-platform/dist/main.js',
    apiEnv(LIMITED_PORT, { AUTH_RATE_LIMIT_PER_IP: '3' }),
  );
  worker = startProcess('apps/prudent-worker/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.WORKER_DATABASE_URL,
    OUTBOX_POLL_INTERVAL_MS: '200',
    WORKER_ID: 'e2e-lifecycle-worker',
    WORKER_HEARTBEAT_FILE: `/tmp/prudent-e2e-lifecycle-${T}.heartbeat`,
    SMTP_URL: sink.url,
    MAIL_FROM: 'Ark Prudent <no-reply@e2e.test>',
    MARKET_DATA_MODE: 'off',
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

describe('C: inactive people get no session and no reset link, and are told nothing', () => {
  /**
   * One person per state, each moved there through the real API: a session they held stops working
   * at once, signing in again answers exactly as a wrong password does, and a reset request answers
   * as for any email but creates no link and sends no email.
   */
  it.each([
    [
      'membership suspended',
      'investor-b',
      () => admin(`/v1/memberships/${sampleId(T, 'membership:investor-b')}/suspend`, { reason: 'Paused' }),
    ],
    [
      'membership ended',
      'meridian-user',
      () => admin(`/v1/memberships/${sampleId(T, 'membership:meridian-user')}/end`, { reason: 'Left' }),
    ],
    [
      'organization suspended',
      'horizon-user',
      () => admin(`/v1/organizations/${sampleOrgId(T, 'horizon')}/suspend`, { reason: 'Under review' }),
    ],
  ] as const)('%s', async (_state, key, withdraw) => {
    const held = (await signIn(email(key))).body.data as { token: string };
    expect((await me(held.token)).status).toBe(200);

    const done = await withdraw();
    expect(done.status, JSON.stringify(done.body)).toBe(200);

    expect((await me(held.token)).status).toBe(401); // revoked, not merely refused
    const refused = await signIn(email(key));
    same(refused, await signIn(email(key), 'not-the-password-1'));
    same(refused, await signIn(`nobody.${randomUUID()}@x.test`));
    expect(refused.status).toBe(401);
    await logged('session refused', login(key));

    const asked = await reset(email(key));
    same(asked, await reset(`nobody.${randomUUID()}@x.test`));
    await logged('reset link withheld: the person has no active membership', login(key));
    expect(await liveLinks(login(key))).toBe(0);
    expect(mailsTo(email(key))).toBe(0);
  });

  it('organization archived: the same, for its members', async () => {
    const org = randomUUID();
    const user = randomUUID();
    const address = `archived.${org.slice(0, 8)}@x.test`;
    await owner.$executeRaw`INSERT INTO organizations (id, tenant_id, type, name) VALUES (${org}::uuid, ${T}::uuid, 'investee', ${`Dormant ${org.slice(0, 8)}`})`;
    const authUserId = await createLogin(owner, T, address, { id: user, displayName: 'Dormant User' });
    await owner.$executeRaw`
      INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_type, role, effective_from)
      VALUES (gen_random_uuid(), ${T}::uuid, ${user}::uuid, ${org}::uuid, 'investee', 'investee', now() - interval '1 day')`;
    const held = (await signIn(address)).body.data as { token: string };
    expect((await me(held.token)).status).toBe(200);

    expect((await admin(`/v1/organizations/${org}/archive`, { reason: 'Wound up' })).status).toBe(200);
    expect((await me(held.token)).status).toBe(401);
    same(await signIn(address), await signIn(address, 'not-the-password-1'));
    await reset(address);
    await logged('reset link withheld: the person has no active membership', authUserId);
    expect(await liveLinks(authUserId)).toBe(0);
  });

  it('a link issued while active dies with the suspension, and a reset never reactivates anyone', async () => {
    const key = 'alpha-user';
    expect((await reset(email(key))).status).toBe(200);
    const link = linkIn(await sink.waitFor(email(key)));
    expect(await liveLinks(login(key))).toBe(1);

    expect(
      (await admin(`/v1/memberships/${sampleId(T, 'membership:alpha-user')}/suspend`, { reason: 'Paused' }))
        .status,
    ).toBe(200);
    expect(await liveLinks(login(key))).toBe(0);
    const token = new URL(link).searchParams.get('token')!;
    const confirm = await post('/v1/auth/password-reset/confirm', { token, password: `new-${randomUUID()}` });
    expect([confirm.status, confirm.body.code]).toEqual([410, 'reset_link_unavailable']);
    const [membership] = await owner.$queryRaw<{ status: string }[]>`
      SELECT status FROM organization_memberships WHERE id = ${sampleId(T, 'membership:alpha-user')}::uuid`;
    expect(membership!.status).toBe('suspended');

    // Reactivation is the only way back, and it restores normal sign-in and reset.
    expect(
      (await admin(`/v1/memberships/${sampleId(T, 'membership:alpha-user')}/reactivate`, { reason: 'Back' }))
        .status,
    ).toBe(200);
    expect((await signIn(email(key))).status).toBe(200);
  });
});

describe('E: reset requests sent by someone other than the owner', () => {
  it('one caller, one address: three requests, then 429 with Retry-After for that caller only', async () => {
    const address = email('prudent-verifier');
    const ip = '203.0.113.10';
    for (let i = 0; i < 3; i++) expect((await reset(address, ip)).status).toBe(200);
    const blocked = await reset(address, ip);
    expect([blocked.status, blocked.body.code]).toEqual([429, 'too_many_requests']);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // The owner, from their own address, is not blocked by what that caller did.
    expect((await reset(address, '203.0.113.11')).status).toBe(200);
    // Nor is the caller's sign-in: the limits are separate buckets.
    expect((await signIn(email('prudent-verifier'))).status).toBe(200);
  });

  it('many callers against one address: every request answered, the inbox gets at most three links', async () => {
    const key = 'investor-a';
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, i) => reset(email(key), `192.0.2.${i + 20}`)),
    );
    expect(answers.map((a) => a.status)).toEqual(Array(10).fill(200));
    await logged('reset link withheld: per-account limit reached', login(key), 7);
    expect(await liveLinks(login(key))).toBe(3);
    await waitFor(async () => mailsTo(email(key)) === 3, 'three reset emails');

    // The owner is not locked out: the links already in their inbox are valid, and one works.
    const link = linkIn(sink.mails.find((m) => m.to.includes(email(key)))!);
    const password = `owner-${randomUUID()}`;
    const done = await post('/v1/auth/password-reset/confirm', {
      token: new URL(link).searchParams.get('token')!,
      password,
    });
    expect(done.status).toBe(200);
    expect((await signIn(email(key), password)).status).toBe(200);
    // A completed reset retires the other outstanding links.
    expect(await liveLinks(login(key))).toBe(0);
  });

  it('after the window expires, the owner can be sent a new link', async () => {
    const key = 'investor-a';
    await owner.$executeRaw`
      UPDATE rate_limit_buckets SET window_start = now() - interval '61 minutes'
       WHERE key = ${`reset:account:${login(key)}`}`;
    const before = mailsTo(email(key));
    expect((await reset(email(key))).status).toBe(200);
    await waitFor(async () => mailsTo(email(key)) === before + 1, 'a new reset email');
  });

  it('many addresses from one caller: the per-IP limit stops it, whatever the addresses', async () => {
    // A fresh address per run: the buckets are shared and outlive the run (a fixed one was still
    // full from the previous run, so every request was refused).
    const ip = `2001:db8:${randomUUID().slice(0, 4)}::1`;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++)
      statuses.push((await reset(`stranger.${randomUUID()}@x.test`, ip, LIMITED)).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });
});
