import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotificationPreferencesSchema, RiskAlertSchema } from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  sampleUserEmail,
  seedSampleData,
} from '@ark-prudent/database';
import { formsWith, sessionCookie } from './portal-forms';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, apiClient, runPasswordHash } from './session';
import { type CapturedMail, startSmtpSink } from './smtp-sink';

/**
 * Risk alerts by email (ARK-37, ADR-041), through the built API and the built worker, to a real SMTP
 * conversation. Opt-in per person, default off; only people whose organization can READ the alert
 * are emailed; each person at most once per alert, even when the worker is handed the events again.
 *
 * On Alpha (investee Alpha, financed by Investor A) the people who opt in are Prudent's
 * administrator and Investor A (both may read Alpha's alerts), Investor B and Horizon (neither may).
 * Alpha's own user may read them but never opts in.
 */
const PORT = 3244;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
const client = apiClient(API);
const ALPHA = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');
const email = (key: SampleUserKey) => sampleUserEmail(T, key);

let api: Started;
let worker: Started;
let sink: Awaited<ReturnType<typeof startSmtpSink>>;
let evidenceDir: string;

const send = (key: SampleUserKey, method: string, path: string, body?: unknown) =>
  client.as(T, key, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const optIn = async (key: SampleUserKey, alertEmails = true) => {
  const res = await send(key, 'PATCH', '/v1/me/notifications', { alertEmails });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(NotificationPreferencesSchema.parse(res.body)).toEqual({ alertEmails });
};
/** Every captured email for one of this tenant's people (the worker relays every tenant's events). */
const mailTo = (key: SampleUserKey): CapturedMail[] => sink.mails.filter((m) => m.to.includes(email(key)));
/** The decoded body: quoted-printable soft breaks undone. */
const body = (m: CapturedMail) => m.raw.replace(/=\r\n/g, '').replace(/=3D/g, '=');
const alertEvents = () =>
  owner.$queryRaw<{ id: string; status: string; to: string; alertId: string }[]>`
    SELECT id::text, status, envelope->'payload'->>'to' AS "to", envelope->'payload'->>'alertId' AS "alertId"
      FROM outbox_events WHERE tenant_id = ${T}::uuid AND event_type = 'alert.email_requested'
     ORDER BY created_at, id`;
/** The worker has relayed every alert email this tenant has queued (the sink is then complete). */
const allRelayed = () =>
  waitFor(
    async () => (await alertEvents()).every((e) => e.status === 'published'),
    'the worker to relay every alert email',
  );
async function raiseManual(title: string) {
  const res = await send('prudent-analyst', 'POST', `/v1/transactions/${ALPHA()}/alerts`, {
    title,
    detail: 'Seen on the site visit: 12 bags short of the delivery note, at NGN 48,000 each.',
    severity: 'high',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return RiskAlertSchema.parse(res.body);
}

beforeAll(async () => {
  await seedSampleData(owner, T, `e2e-alert-emails-${T.slice(0, 8)}`, {
    passwordHash: await runPasswordHash(),
  });
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  evidenceDir = await mkdtemp(join(tmpdir(), 'e2e-alert-emails-'));
  sink = await startSmtpSink();
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-alert-emails-secret-0123456789abcdefghijkl',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    ALERT_SWEEP_INTERVAL_SECONDS: '0',
    EVIDENCE_DIR: evidenceDir,
    PORTAL_URL_ADMIN: 'https://admin.e2e.test',
    PORTAL_URL_INVESTOR: 'https://investor.e2e.test',
    PORTAL_URL_INVESTEE: 'https://investee.e2e.test',
  });
  worker = startProcess('apps/prudent-worker/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.WORKER_DATABASE_URL,
    OUTBOX_POLL_INTERVAL_MS: '200',
    WORKER_ID: 'e2e-alert-emails-worker',
    WORKER_HEARTBEAT_FILE: `/tmp/prudent-e2e-alert-emails-${T}.heartbeat`,
    SMTP_URL: sink.url,
    MAIL_FROM: 'Ark Prudent <no-reply@e2e.test>',
    MARKET_DATA_MODE: 'off',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  expect(await worker.stop()).toBe(0);
  await sink.close();
  await owner.$disconnect();
  const { rm } = await import('node:fs/promises');
  await rm(evidenceDir, { recursive: true, force: true });
});

describe('each person chooses, for themselves only', () => {
  it('starts OFF for everyone', async () => {
    for (const key of ['prudent-admin', 'investor-a', 'alpha-user'] as const) {
      const res = await send(key, 'GET', '/v1/me/notifications');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ alertEmails: false });
    }
  });

  it('is refused without a session, and with anything but a boolean', async () => {
    const anonymous = await client.send('/v1/me/notifications', {
      method: 'PATCH',
      body: JSON.stringify({ alertEmails: true }),
    });
    expect(anonymous.status).toBe(401);
    for (const bad of [{ alertEmails: 'yes' }, {}, { alertEmails: true, userId: randomUUID() }])
      expect((await send('investor-a', 'PATCH', '/v1/me/notifications', bad)).status).toBe(400);
  });

  it("turning it on changes the caller's own preference and nobody else's", async () => {
    for (const key of ['prudent-admin', 'investor-a', 'investor-b', 'horizon-user'] as const)
      await optIn(key);
    expect((await send('investor-a', 'GET', '/v1/me/notifications')).body).toEqual({ alertEmails: true });
    expect((await send('alpha-user', 'GET', '/v1/me/notifications')).body).toEqual({ alertEmails: false });
    expect((await send('prudent-analyst', 'GET', '/v1/me/notifications')).body).toEqual({
      alertEmails: false,
    });
  });
});

describe('an alert raised on Alpha', () => {
  let manual: Awaited<ReturnType<typeof raiseManual>>;

  it('emails the opted-in people who can read it, each once, with a link to it on their own portal', async () => {
    manual = await raiseManual('Delivery short at the warehouse');
    const [admin, investor] = await Promise.all([
      sink.waitFor(email('prudent-admin')),
      sink.waitFor(email('investor-a')),
    ]);
    await allRelayed();

    expect(admin.raw).toContain('Subject: Risk alert (high) on TX-ALPHA-SESAME');
    expect(body(admin)).toContain(`https://admin.e2e.test/alerts/${manual.id}`);
    expect(body(investor)).toContain(`https://investor.e2e.test/alerts/${manual.id}`);
    expect(body(investor)).toContain('https://investor.e2e.test/notifications');
    // Nothing beyond the rule, severity and reference: not the operator's title, detail or amount.
    for (const m of [admin, investor]) {
      expect(body(m)).not.toContain('Delivery short');
      expect(body(m)).not.toContain('48,000');
      expect(body(m)).not.toContain('12 bags');
    }

    // Opted in but unable to read the alert: nothing. Able to read it but not opted in: nothing.
    for (const key of ['investor-b', 'horizon-user', 'alpha-user', 'prudent-analyst'] as const)
      expect(mailTo(key), key).toEqual([]);
    expect(mailTo('prudent-admin')).toHaveLength(1);
    expect(mailTo('investor-a')).toHaveLength(1);
    // One queued event per recipient, and only for them.
    expect((await alertEvents()).map((e) => [e.to, e.alertId]).sort()).toEqual(
      [
        [email('investor-a'), manual.id],
        [email('prudent-admin'), manual.id],
      ].sort(),
    );
  });

  it('sends nothing new when the worker is handed the same events again', async () => {
    const before = sink.mails.length;
    const events = await alertEvents();
    // A crash after sending and before marking the event published: the relay claims it again.
    await owner.$executeRaw`
      UPDATE outbox_events SET status = 'pending', published_at = NULL, available_at = now(),
             locked_by = NULL, locked_until = NULL
       WHERE tenant_id = ${T}::uuid AND event_type = 'alert.email_requested'`;
    expect((await alertEvents()).every((e) => e.status === 'pending')).toBe(true);
    await allRelayed();
    const receipts = await owner.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM inbox_receipts
       WHERE consumer = 'email:alert.email_requested' AND event_id = ANY(${events.map((e) => e.id)}::uuid[])`;
    expect(Number(receipts[0]!.n)).toBe(events.length);
    expect(sink.mails.length).toBe(before);
    expect(mailTo('prudent-admin')).toHaveLength(1);
    expect(mailTo('investor-a')).toHaveLength(1);
  });

  it('a published report that raises a shortfall alert emails the same people', async () => {
    const created = await send('prudent-analyst', 'POST', `/v1/transactions/${ALPHA()}/reports`, {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-20',
      visitDates: ['2026-12-18'],
      siteLocation: 'Dawanau grain market warehouse, Kano',
      summary: 'Counted 80 t against 100 t expected.',
      verifiedVolume: '80',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    expect((await send('prudent-analyst', 'POST', `/v1/reports/${id}/submit`)).status).toBe(200);
    const published = await send('prudent-verifier', 'POST', `/v1/reports/${id}/publish`, {
      issuesFound: true,
    });
    expect(published.status, JSON.stringify(published.body)).toBe(200);

    await waitFor(() => Promise.resolve(mailTo('investor-a').length === 2), 'the shortfall email');
    await allRelayed();
    const shortfall = mailTo('investor-a')[1]!;
    expect(body(shortfall)).toContain('procurement shortfall');
    // No volumes or deviation in the email: they are behind the link.
    expect(body(shortfall)).not.toMatch(/\b80(\.000)? ?(t|tonnes?)\b|\b20(\.00)? ?%|2000 ?bps/);
    expect(mailTo('prudent-admin')).toHaveLength(2);
    for (const key of ['investor-b', 'horizon-user', 'alpha-user'] as const)
      expect(mailTo(key), key).toEqual([]);
  });

  it('stops when the person turns it off', async () => {
    await optIn('investor-a', false);
    const next = await raiseManual('Second visit, gate locked');
    await waitFor(() => Promise.resolve(mailTo('prudent-admin').length === 3), 'the third email to Prudent');
    await allRelayed();
    expect(body(mailTo('prudent-admin')[2]!)).toContain(next.id);
    expect(mailTo('investor-a')).toHaveLength(2);
  });
});

describe('the Notifications page, from the account menu of every portal', () => {
  const portals: Started[] = [];
  const ADMIN = 'http://127.0.0.1:3245';
  const INVESTOR = 'http://127.0.0.1:3246';
  const start = (name: string, port: number) => {
    const entry = `apps/${name}/.next/standalone/apps/${name}/server.js`;
    if (!existsSync(`${REPO_ROOT}/${entry}`)) throw new Error(`${entry} missing: run \`pnpm build\``);
    return startProcess(entry, {
      APP_ENV: 'test',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      PRUDENT_API_URL: API,
    });
  };
  beforeAll(async () => {
    portals.push(start('prudent-admin-portal', 3245), start('investor-portal', 3246));
    await Promise.all([
      waitFor(httpOk(`${ADMIN}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`${INVESTOR}/api/health`), 'investor-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const signIn = async (origin: string, key: SampleUserKey) => {
    const res = await fetch(`${origin}/auth/sign-in`, {
      method: 'POST',
      redirect: 'manual',
      headers: { origin },
      body: new URLSearchParams({ email: email(key), password: RUN_PASSWORD }),
    });
    expect(res.headers.get('location'), `${key} signs in`).toBe('/');
    return sessionCookie(res)!;
  };
  const page = async (origin: string, cookie: string, path: string) =>
    (await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' })).text();
  /** Press the page's one button, as a browser without JavaScript does; returns where it sent us. */
  const press = async (origin: string, cookie: string) => {
    const [form, ...others] = formsWith(await page(origin, cookie, '/notifications'), 'alertEmails');
    expect(others).toEqual([]);
    const body = new FormData();
    for (const [k, v] of Object.entries(form!.fields)) for (const one of [v].flat()) body.append(k, one);
    const res = await fetch(`${origin}/notifications`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin },
      body,
    });
    expect(res.status).toBe(303);
    return new URL(res.headers.get('location')!, origin);
  };

  for (const [portal, origin, key] of [
    ['admin', () => ADMIN, 'prudent-verifier'],
    ['investor', () => INVESTOR, 'investor-b'],
  ] as const)
    it(`${portal}: linked from the account menu, shows the person's own choice, and flips it`, async () => {
      const cookie = await signIn(origin(), key);
      // The menu opens on a click, so its items travel in the page's server-component payload.
      expect(await page(origin(), cookie, '/')).toMatch(/href(="|\\":\\")\/notifications/);
      const before = (await send(key, 'GET', '/v1/me/notifications')).body.alertEmails as boolean;
      expect(await page(origin(), cookie, '/notifications')).toContain(
        before ? 'Turn off alert emails' : 'Turn on alert emails',
      );
      const landed = await press(origin(), cookie);
      expect(landed.pathname).toBe('/notifications');
      expect(landed.searchParams.get('notice')).toBe(before ? 'alert_emails_off' : 'alert_emails_on');
      expect((await send(key, 'GET', '/v1/me/notifications')).body).toEqual({ alertEmails: !before });
      expect(await page(origin(), cookie, '/notifications')).toContain(
        before ? 'Turn on alert emails' : 'Turn off alert emails',
      );
    });
});
