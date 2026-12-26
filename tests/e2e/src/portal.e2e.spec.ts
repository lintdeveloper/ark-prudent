import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabaseClient,
  sampleTransactionId,
  sampleUserEmail,
  sampleUserId,
  seedSampleData,
} from '@ark-prudent/database';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, runPasswordHash } from './session';

/**
 * Each portal is started from its STANDALONE output (the deployable artefact), alone, and driven
 * over HTTP the way a browser drives it: the proxy turns a visitor away, the sign-in handler seals
 * a session cookie, and the next request with that cookie renders the member's own dashboard.
 *
 * Two modes (ADR-018). `demo` serves the sample book with no password, so it is driven end to end.
 * `api` signs in through the real API and reads and acts through it (session 24): the last describe
 * drives a monitoring report from draft to an investor's screen through three portals, posting the
 * pages' own forms as a browser without JavaScript does, and asserts what landed in the database.
 */
const API_PORT = 3192;
const API = `http://127.0.0.1:${API_PORT}`;
const PORTALS = [
  {
    name: 'prudent-admin-portal',
    id: 'admin',
    title: 'Prudent Admin Portal',
    port: 3193,
    persona: 'admin',
    dashboard: 'Ready for you to verify',
    other: 'investor-a',
  },
  {
    name: 'investor-portal',
    id: 'investor',
    title: 'Investor Portal',
    port: 3194,
    persona: 'investor-a',
    dashboard: 'Your book',
    other: 'alpha-user',
  },
  {
    name: 'investee-portal',
    id: 'investee',
    title: 'Investee Portal',
    port: 3195,
    persona: 'alpha-user',
    dashboard: 'Your financing',
    other: 'admin',
  },
] as const;

const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
let api: Started;

beforeAll(async () => {
  await seedSampleData(owner, T, `e2e-portal-${T.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    PORT: String(API_PORT),
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-portal-secret-0123456789abcdefghijklmnopq',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

function startPortal(name: string, port: number, data: 'demo' | 'api'): Started {
  const entry = `apps/${name}/.next/standalone/apps/${name}/server.js`;
  if (!existsSync(`${REPO_ROOT}/${entry}`)) throw new Error(`${entry} missing: run \`pnpm build\``);
  return startProcess(entry, {
    APP_ENV: 'test',
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    PRUDENT_API_URL: API,
    PORTAL_DATA: data,
  });
}

/** A form POST from the portal's own origin, as its sign-in page sends it; redirects are not followed. */
const signIn = (origin: string, fields: Record<string, string>, withOrigin = true) =>
  fetch(`${origin}/auth/sign-in`, {
    method: 'POST',
    redirect: 'manual',
    headers: withOrigin ? { origin } : {},
    body: new URLSearchParams(fields),
  });

/** Each portal's own cookie name: browsers do not separate cookies by port, so a shared one collided. */
const cookieName = (id: string) => `ark_${id}_session`;

/** The sealed session cookie a response sets, as `name=value`, or undefined. */
const sessionCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .find((c) => /^ark_[a-z]+_session=./.test(c));

/** Whether a response tells the browser to drop the session cookie. */
const clearsSession = (res: Response) =>
  res.headers.getSetCookie().some((c) => /^ark_[a-z]+_session=;/.test(c));

/** The status pages are GETs any site can link to: a valid member must come out of each signed in. */
const STATUS_PAGES = ['/auth/wrong-portal', '/auth/suspended', '/auth/expired'] as const;

describe.each(PORTALS)(
  '$name, demo mode (standalone build)',
  ({ name, id, title, port, persona, dashboard, other }) => {
    const origin = `http://127.0.0.1:${port}`;
    let portal: Started;

    beforeAll(async () => {
      portal = startPortal(name, port, 'demo');
      await waitFor(httpOk(`${origin}/api/health`), name);
    });
    afterAll(async () => {
      await portal.stop();
    });

    it('serves its own liveness endpoint', async () => {
      const res = await fetch(`${origin}/api/health`);
      expect(await res.json()).toMatchObject({ status: 'ok', service: name });
    });

    it('sends a visitor without a session to sign in, and renders that page framed by nobody', async () => {
      const home = await fetch(`${origin}/`, { redirect: 'manual' });
      expect([307, 308]).toContain(home.status);
      expect(new URL(home.headers.get('location')!, origin).pathname).toBe('/sign-in');

      const page = await fetch(`${origin}/sign-in`);
      expect(page.status).toBe(200);
      expect(page.headers.get('x-frame-options')).toBe('DENY');
      expect(await page.text()).toContain(title);
    });

    it('signs a person of its own kind in and renders their dashboard', async () => {
      const res = await signIn(origin, { persona });
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/');
      const cookie = sessionCookie(res);
      expect(cookie?.startsWith(`${cookieName(id)}=`)).toBe(true);

      const home = await fetch(`${origin}/`, { headers: { cookie: cookie! }, redirect: 'manual' });
      expect(home.status).toBe(200);
      expect(await home.text()).toContain(dashboard);
    });

    it('leaves a signed-in member signed in when another site links them to a status page', async () => {
      const cookie = sessionCookie(await signIn(origin, { persona }))!;
      for (const page of STATUS_PAGES) {
        const res = await fetch(`${origin}${page}`, { headers: { cookie }, redirect: 'manual' });
        expect(res.status, page).toBe(303);
        expect(res.headers.get('location'), page).toBe('/');
        expect(clearsSession(res), page).toBe(false);
      }
      const home = await fetch(`${origin}/`, { headers: { cookie }, redirect: 'manual' });
      expect(home.status).toBe(200);
    });

    it('refuses a person of another kind, and a sign-in posted from another origin, with no session', async () => {
      const wrong = await signIn(origin, { persona: other });
      expect(wrong.status).toBe(303);
      expect(wrong.headers.get('location')).toBe('/sign-in?error=wrong_portal');
      expect(sessionCookie(wrong)).toBeUndefined();

      const forged = await signIn(origin, { persona }, false);
      expect(forged.headers.get('location')).toBe('/sign-in?error=origin');
      expect(sessionCookie(forged)).toBeUndefined();
    });

    it('does not take a forged cookie for a session', async () => {
      const home = await fetch(`${origin}/`, {
        headers: { cookie: `${cookieName(id)}=demo:admin` },
        redirect: 'manual',
      });
      expect([303, 307, 308]).toContain(home.status);
      expect(new URL(home.headers.get('location')!, origin).pathname).toBe('/sign-in');
    });
  },
);

describe('two portals side by side, demo mode', () => {
  const admin = 'http://127.0.0.1:3196';
  const investor = 'http://127.0.0.1:3197';
  let started: Started[] = [];

  beforeAll(async () => {
    started = [
      startPortal('prudent-admin-portal', 3196, 'demo'),
      startPortal('investor-portal', 3197, 'demo'),
    ];
    await waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal');
    await waitFor(httpOk(`${investor}/api/health`), 'investor-portal');
  });
  afterAll(async () => {
    for (const p of started) await p.stop();
  });

  it('keeps one session per portal, so signing in to one does not sign the other out', async () => {
    const a = sessionCookie(await signIn(admin, { persona: 'admin' }))!;
    const i = sessionCookie(await signIn(investor, { persona: 'investor-a' }))!;
    expect(a.split('=')[0]).not.toBe(i.split('=')[0]);
    // A browser on localhost sends both cookies to both ports; each portal reads only its own.
    const both = `${a}; ${i}`;
    expect((await fetch(`${admin}/`, { headers: { cookie: both }, redirect: 'manual' })).status).toBe(200);
    expect((await fetch(`${investor}/`, { headers: { cookie: both }, redirect: 'manual' })).status).toBe(200);
  });

  it('still signs out, at the wrong-portal page, a session that really is for another kind', async () => {
    // The admin's sealed session presented under the investor portal's cookie name.
    const sealed = sessionCookie(await signIn(admin, { persona: 'admin' }))!
      .split('=')
      .slice(1)
      .join('=');
    const cookie = `${cookieName('investor')}=${sealed}`;
    const home = await fetch(`${investor}/`, { headers: { cookie }, redirect: 'manual' });
    expect(new URL(home.headers.get('location')!, investor).pathname).toBe('/auth/wrong-portal');
    const page = await fetch(`${investor}/auth/wrong-portal`, { headers: { cookie }, redirect: 'manual' });
    expect(page.headers.get('location')).toBe('/sign-in?error=wrong_portal');
    expect(clearsSession(page)).toBe(true);
  });
});

describe('prudent-admin-portal, api mode: sign-in through the API', () => {
  const port = 3216;
  const origin = `http://127.0.0.1:${port}`;
  let portal: Started;

  beforeAll(async () => {
    portal = startPortal('prudent-admin-portal', port, 'api');
    await waitFor(httpOk(`${origin}/api/health`), 'prudent-admin-portal (api)');
  });
  afterAll(async () => {
    await portal.stop();
  });

  it('admits Prudent staff with the session the API issued', async () => {
    const res = await signIn(origin, {
      email: sampleUserEmail(T, 'prudent-admin'),
      password: RUN_PASSWORD,
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
    expect(sessionCookie(res)).toBeDefined();
  });

  it('does not revoke a valid session when another site links to the wrong-portal page', async () => {
    const cookie = sessionCookie(
      await signIn(origin, { email: sampleUserEmail(T, 'prudent-admin'), password: RUN_PASSWORD }),
    )!;
    const linked = await fetch(`${origin}/auth/wrong-portal`, { headers: { cookie }, redirect: 'manual' });
    expect(linked.headers.get('location')).toBe('/');
    expect(clearsSession(linked)).toBe(false);
    // /auth/expired asks the API who this is: had the token been revoked it would clear the cookie
    // and send them to sign in; it sends them home, so the API still honours the session.
    const after = await fetch(`${origin}/auth/expired`, { headers: { cookie }, redirect: 'manual' });
    expect(after.headers.get('location')).toBe('/');
    expect(clearsSession(after)).toBe(false);
  });

  it('turns away a wrong password, and an investor, without a session', async () => {
    // Built at run time: a literal here reads as a hardcoded credential to secret scanners.
    const wrongPassword = `${RUN_PASSWORD}-${randomUUID()}`;
    const bad = await signIn(origin, { email: sampleUserEmail(T, 'prudent-admin'), password: wrongPassword });
    expect(bad.headers.get('location')).toBe('/sign-in?error=invalid_credentials');
    expect(sessionCookie(bad)).toBeUndefined();

    // The API accepts the investor's password; the portal asks who they are and signs them out again.
    const investor = await signIn(origin, {
      email: sampleUserEmail(T, 'investor-a'),
      password: RUN_PASSWORD,
    });
    expect(investor.headers.get('location')).toBe('/sign-in?error=wrong_portal');
    expect(sessionCookie(investor)).toBeUndefined();
  });

  it('never accepts a demo session in api mode', async () => {
    // A real demo session, sealed by the demo-mode portal of the same app with the same local secret.
    const demo = startPortal('prudent-admin-portal', 3217, 'demo');
    try {
      await waitFor(httpOk('http://127.0.0.1:3217/api/health'), 'prudent-admin-portal (demo)');
      const cookie = sessionCookie(
        await fetch('http://127.0.0.1:3217/auth/sign-in', {
          method: 'POST',
          redirect: 'manual',
          headers: { origin: 'http://127.0.0.1:3217' },
          body: new URLSearchParams({ persona: 'admin' }),
        }),
      );
      expect(cookie).toBeDefined();
      const home = await fetch(`${origin}/`, { headers: { cookie: cookie! }, redirect: 'manual' });
      expect([303, 307, 308]).toContain(home.status);
      expect(new URL(home.headers.get('location')!, origin).pathname).toBe('/auth/expired');
    } finally {
      await demo.stop();
    }
  });
});

/** One form on a rendered page, as a browser without JavaScript would post it: its hidden fields. */
type PageForm = { fields: Record<string, string> };

/** The forms on a page whose fields include `field`, in page order. */
function formsWith(html: string, field: string): PageForm[] {
  const forms: PageForm[] = [];
  for (const [, body] of html.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/g)) {
    const fields: Record<string, string> = {};
    for (const [tag] of body!.matchAll(/<(?:input|textarea|select)\b[^>]*>/g)) {
      const name = /\bname="([^"]+)"/.exec(tag)?.[1];
      if (!name) continue;
      fields[name.replace(/&amp;/g, '&')] = /\bvalue="([^"]*)"/.exec(tag)?.[1]?.replace(/&amp;/g, '&') ?? '';
    }
    if (field in fields && Object.keys(fields).some((k) => k.startsWith('$ACTION_ID_')))
      forms.push({ fields });
  }
  return forms;
}

describe('api mode, end to end: a report from draft to the investor, through the portals', () => {
  const ADMIN = 3198;
  const INVESTOR = 3199;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investor = `http://127.0.0.1:${INVESTOR}`;
  let portals: Started[] = [];
  const alpha = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');

  beforeAll(async () => {
    portals = [
      startPortal('prudent-admin-portal', ADMIN, 'api'),
      startPortal('investor-portal', INVESTOR, 'api'),
    ];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal (api)'),
      waitFor(httpOk(`${investor}/api/health`), 'investor-portal (api)'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Parameters<typeof sampleUserEmail>[1]) => {
    const res = await signIn(origin, { email: sampleUserEmail(T, user), password: RUN_PASSWORD });
    expect(res.headers.get('location'), `${user} signs in`).toBe('/');
    return sessionCookie(res)!;
  };
  const page = async (origin: string, cookie: string, path: string) => {
    const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: res.status, html: await res.text() };
  };
  /** Post a page's form with `values` filled in; returns where the action sent the browser. */
  const post = async (
    origin: string,
    cookie: string,
    path: string,
    form: PageForm,
    values: Record<string, string>,
  ) => {
    const body = new FormData();
    for (const [k, v] of Object.entries({ ...form.fields, ...values })) body.append(k, v);
    const res = await fetch(`${origin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin },
      body,
    });
    expect(res.status, `POST ${path}`).toBe(303);
    return new URL(res.headers.get('location')!, origin);
  };

  it('renders the dashboard from the API, not the sample book', async () => {
    const cookie = await as(admin, 'prudent-analyst');
    const home = await page(admin, cookie, '/');
    expect(home.status).toBe(200);
    // The seeded reference exists only in the database: the sample book's are TXN-2026-….
    expect(home.html).toContain('TX-ALPHA-SESAME');
  });

  it('drafts, submits, refuses the drafter as publisher, publishes, and shows the investor', async () => {
    // The administrator both drafts and may publish: the one role the maker-checker rule is about.
    const drafter = await as(admin, 'prudent-admin');
    const analyst = await as(admin, 'prudent-analyst');
    const verifier = await as(admin, 'prudent-verifier');
    const investorA = await as(investor, 'investor-a');

    // 1. The administrator drafts a report on Alpha through the portal's own form.
    const draftPage = await page(admin, drafter, `/reports/new?transactionId=${alpha()}`);
    const [draftForm] = formsWith(draftPage.html, 'verifiedVolume');
    expect(draftForm, 'the new-report form').toBeDefined();
    const drafted = await post(admin, drafter, '/reports/new', draftForm!, {
      transactionId: alpha(),
      visitDate: '2026-12-20',
      siteLocation: 'Alpha warehouse, Kano',
      verifiedVolume: '85',
      summary: 'Stock counted bag by bag; two suppliers late.',
    });
    expect(drafted.searchParams.get('notice')).toBe('report_created');
    const id = drafted.pathname.split('/').pop()!;
    let row = await owner.monitoringReport.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({
      tenantId: T,
      transactionId: alpha(),
      status: 'draft',
      siteLocation: 'Alpha warehouse, Kano',
    });
    expect(row.verifiedVolume?.toString()).toBe('85');

    // A draft is Prudent's working paper: the investor's portal does not have it (ADR-026).
    expect((await page(investor, investorA, `/reports/${id}`)).status).toBe(404);

    // 2. The drafter submits it.
    const [submitForm] = formsWith((await page(admin, drafter, `/reports/${id}`)).html, 'id');
    expect((await post(admin, drafter, `/reports/${id}`, submitForm!, {})).searchParams.get('notice')).toBe(
      'report_submitted',
    );
    expect((await owner.monitoringReport.findUniqueOrThrow({ where: { id } })).status).toBe('submitted');

    // 3. The drafter posts the publish form anyway (the page does not offer it to them): the API
    //    refuses, so the portal shows the API's own code and nothing is published.
    const [publishForm] = formsWith((await page(admin, verifier, `/reports/${id}`)).html, 'issuesFound');
    expect(publishForm, 'the verifier is offered the publish form').toBeDefined();
    const refused = await post(admin, drafter, `/reports/${id}`, publishForm!, { issuesFound: 'yes' });
    expect(refused.searchParams.get('error')).toBe('maker_checker_required');
    // An analyst may never publish, contributor or not: the API's role check, with its own code.
    const analystTry = await post(admin, analyst, `/reports/${id}`, publishForm!, { issuesFound: 'yes' });
    expect(analystTry.searchParams.get('error')).toBe('forbidden');
    expect((await owner.monitoringReport.findUniqueOrThrow({ where: { id } })).status).toBe('submitted');

    // 4. The verifier publishes it.
    const published = await post(admin, verifier, `/reports/${id}`, publishForm!, { issuesFound: 'yes' });
    expect(published.searchParams.get('notice')).toBe('report_published');
    row = await owner.monitoringReport.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('published');
    expect(row.publishedByUserId).toBe(sampleUserId(T, 'prudent-verifier'));

    // 85 t of 100 t against a 10 % threshold: publishing raised the shortfall alert in the same step.
    const alerts = await owner.riskAlert.findMany({
      where: { tenantId: T, transactionId: alpha(), rule: 'procurement_shortfall' },
    });
    expect(alerts.map((a) => a.status)).toEqual(['open']);

    // 5. The investor now sees the report, its verified volume, and the alert, through their own portal.
    const report = await page(investor, investorA, `/reports/${id}`);
    expect(report.status).toBe(200);
    expect(report.html).toContain('Alpha warehouse, Kano');
    const tx = await page(investor, investorA, `/transactions/${alpha()}`);
    expect(tx.status).toBe(200);
    expect(tx.html).toMatch(/85 tonne/);
    const alertList = await page(investor, investorA, '/alerts');
    expect(alertList.html).toContain('TX-ALPHA-SESAME');

    // 6. Prudent acknowledges the alert. Acknowledged is still open, so the investor's dashboard
    //    keeps showing it (it counted only status 'open' before the session-24 review).
    const [shortfall] = alerts;
    const alertPage = await page(admin, verifier, `/alerts/${shortfall!.id}`);
    const acknowledgeForm = formsWith(alertPage.html, 'note')[1];
    const acknowledged = await post(admin, verifier, `/alerts/${shortfall!.id}`, acknowledgeForm!, {
      note: 'Second supplier being contracted.',
    });
    expect(acknowledged.searchParams.get('notice')).toBe('alert_acknowledged');
    expect((await owner.riskAlert.findUniqueOrThrow({ where: { id: shortfall!.id } })).status).toBe(
      'acknowledged',
    );
    const home = await page(investor, investorA, '/');
    expect(home.status).toBe(200);
    // The "Open alerts" tile counts it: its number, and the words that go with a non-zero count.
    expect(home.html).toMatch(/Open alerts<\/span>[\s\S]{0,200}?tabular-nums">1</);
    expect(home.html).toContain('Prudent is on it');
    expect(home.html).not.toContain('nothing open');
  });

  it('records a repayment once, however many times the same form is posted', async () => {
    const adminUser = await as(admin, 'prudent-admin');
    const before = await owner.principalRepayment.aggregate({
      where: { tenantId: T, transactionId: alpha() },
      _sum: { amountKobo: true },
      _count: true,
    });
    const [repayForm] = formsWith(
      (await page(admin, adminUser, `/transactions/${alpha()}?tab=repayments`)).html,
      'receivedOn',
    );
    expect(repayForm, 'the record-repayment form').toBeDefined();
    const values = { amount: '5,000,000', reference: `RCPT-E2E-${T.slice(0, 8)}`, receivedOn: '2026-12-21' };
    for (let i = 0; i < 2; i++) {
      const to = await post(admin, adminUser, `/transactions/${alpha()}`, repayForm!, values);
      expect(to.searchParams.get('notice'), `post ${i + 1}`).toBe('repayment_recorded');
    }
    const after = await owner.principalRepayment.aggregate({
      where: { tenantId: T, transactionId: alpha() },
      _sum: { amountKobo: true },
      _count: true,
    });
    expect(after._count).toBe(before._count + 1);
    expect(after._sum.amountKobo! - before._sum.amountKobo!).toBe(500_000_000n);

    // The same reference with a different amount is refused with the API's code, and changes nothing.
    const clash = await post(admin, adminUser, `/transactions/${alpha()}`, repayForm!, {
      ...values,
      amount: '6,000,000',
    });
    expect(clash.searchParams.get('error')).toBe('reference_taken');
    expect(await owner.principalRepayment.count({ where: { tenantId: T, transactionId: alpha() } })).toBe(
      after._count,
    );
  });
});
