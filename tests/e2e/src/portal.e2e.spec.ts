import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabaseClient,
  sampleOrgId,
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
 * Every portal signs in through the real API and reads and acts through it (ADR-018 §5): the last
 * describes drive a monitoring report from draft to an investor's screen through the portals,
 * posting the pages' own forms as a browser without JavaScript does, and assert what landed in the
 * database.
 */
const API_PORT = 3192;
const API = `http://127.0.0.1:${API_PORT}`;
const PORTALS = [
  {
    name: 'prudent-admin-portal',
    id: 'admin',
    title: 'Prudent Admin Portal',
    port: 3193,
    persona: 'prudent-admin',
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
    other: 'prudent-admin',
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
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    EVIDENCE_DIR: await mkdtemp(join(tmpdir(), 'e2e-portal-evidence-')),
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

function startPortal(name: string, port: number): Started {
  const entry = `apps/${name}/.next/standalone/apps/${name}/server.js`;
  if (!existsSync(`${REPO_ROOT}/${entry}`)) throw new Error(`${entry} missing: run \`pnpm build\``);
  return startProcess(entry, {
    APP_ENV: 'test',
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
    PRUDENT_API_URL: API,
  });
}

/** A form POST from the portal's own origin, as its sign-in page sends it; redirects are not followed. */
const signInForm = (origin: string, fields: Record<string, string>, withOrigin = true) =>
  fetch(`${origin}/auth/sign-in`, {
    method: 'POST',
    redirect: 'manual',
    headers: withOrigin ? { origin } : {},
    body: new URLSearchParams(fields),
  });

type Person = Parameters<typeof sampleUserEmail>[1];
/** Sign a seeded person in through the portal's form, with the run's password. */
const signIn = (origin: string, person: Person, withOrigin = true) =>
  signInForm(origin, { email: sampleUserEmail(T, person), password: RUN_PASSWORD }, withOrigin);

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

describe.each(PORTALS)('$name (standalone build)', ({ name, id, title, port, persona, dashboard, other }) => {
  const origin = `http://127.0.0.1:${port}`;
  let portal: Started;

  beforeAll(async () => {
    portal = startPortal(name, port);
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
    const res = await signIn(origin, persona);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
    const cookie = sessionCookie(res);
    expect(cookie?.startsWith(`${cookieName(id)}=`)).toBe(true);

    const home = await fetch(`${origin}/`, { headers: { cookie: cookie! }, redirect: 'manual' });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain(dashboard);
  });

  it('leaves a signed-in member signed in when another site links them to a status page', async () => {
    const cookie = sessionCookie(await signIn(origin, persona))!;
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
    const wrong = await signIn(origin, other);
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get('location')).toBe('/sign-in?error=wrong_portal');
    expect(sessionCookie(wrong)).toBeUndefined();

    const forged = await signIn(origin, persona, false);
    expect(forged.headers.get('location')).toBe('/sign-in?error=origin');
    expect(sessionCookie(forged)).toBeUndefined();
  });

  it('does not take a forged cookie for a session', async () => {
    const home = await fetch(`${origin}/`, {
      headers: { cookie: `${cookieName(id)}=not-a-sealed-session` },
      redirect: 'manual',
    });
    expect([303, 307, 308]).toContain(home.status);
    expect(new URL(home.headers.get('location')!, origin).pathname).toBe('/sign-in');
  });
});

describe('two portals side by side', () => {
  const admin = 'http://127.0.0.1:3196';
  const investor = 'http://127.0.0.1:3197';
  let started: Started[] = [];

  beforeAll(async () => {
    started = [startPortal('prudent-admin-portal', 3196), startPortal('investor-portal', 3197)];
    await waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal');
    await waitFor(httpOk(`${investor}/api/health`), 'investor-portal');
  });
  afterAll(async () => {
    for (const p of started) await p.stop();
  });

  it('keeps one session per portal, so signing in to one does not sign the other out', async () => {
    const a = sessionCookie(await signIn(admin, 'prudent-admin'))!;
    const i = sessionCookie(await signIn(investor, 'investor-a'))!;
    expect(a.split('=')[0]).not.toBe(i.split('=')[0]);
    // A browser on localhost sends both cookies to both ports; each portal reads only its own.
    const both = `${a}; ${i}`;
    expect((await fetch(`${admin}/`, { headers: { cookie: both }, redirect: 'manual' })).status).toBe(200);
    expect((await fetch(`${investor}/`, { headers: { cookie: both }, redirect: 'manual' })).status).toBe(200);
  });

  it('still signs out, at the wrong-portal page, a session that really is for another kind', async () => {
    // The admin's sealed session presented under the investor portal's cookie name.
    const sealed = sessionCookie(await signIn(admin, 'prudent-admin'))!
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

describe('prudent-admin-portal: sessions belong to the API', () => {
  const port = 3216;
  const origin = `http://127.0.0.1:${port}`;
  let portal: Started;

  beforeAll(async () => {
    portal = startPortal('prudent-admin-portal', port);
    await waitFor(httpOk(`${origin}/api/health`), 'prudent-admin-portal');
  });
  afterAll(async () => {
    await portal.stop();
  });

  it('does not revoke a valid session when another site links to the wrong-portal page', async () => {
    const cookie = sessionCookie(await signIn(origin, 'prudent-admin'))!;
    const linked = await fetch(`${origin}/auth/wrong-portal`, { headers: { cookie }, redirect: 'manual' });
    expect(linked.headers.get('location')).toBe('/');
    expect(clearsSession(linked)).toBe(false);
    // /auth/expired asks the API who this is: had the token been revoked it would clear the cookie
    // and send them to sign in; it sends them home, so the API still honours the session.
    const after = await fetch(`${origin}/auth/expired`, { headers: { cookie }, redirect: 'manual' });
    expect(after.headers.get('location')).toBe('/');
    expect(clearsSession(after)).toBe(false);
  });

  it('turns away a wrong password without a session', async () => {
    // Built at run time: a literal here reads as a hardcoded credential to secret scanners.
    const wrongPassword = `${RUN_PASSWORD}-${randomUUID()}`;
    const bad = await signInForm(origin, {
      email: sampleUserEmail(T, 'prudent-admin'),
      password: wrongPassword,
    });
    expect(bad.headers.get('location')).toBe('/sign-in?error=invalid_credentials');
    expect(sessionCookie(bad)).toBeUndefined();
  });

  it('signs out at the API: the same cookie, replayed afterwards, is refused', async () => {
    const cookie = sessionCookie(await signIn(origin, 'prudent-admin'))!;
    expect((await fetch(`${origin}/`, { headers: { cookie }, redirect: 'manual' })).status).toBe(200);
    const out = await fetch(`${origin}/auth/sign-out`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin },
    });
    expect(out.headers.get('location')).toBe('/sign-in?notice=signed_out');
    expect(clearsSession(out)).toBe(true);
    // A copy of the cookie kept from before (another tab, a stolen one) still unseals: only the API
    // can say the session behind it is gone.
    const replayed = await fetch(`${origin}/`, { headers: { cookie }, redirect: 'manual' });
    expect(new URL(replayed.headers.get('location')!, origin).pathname).toBe('/auth/expired');
  });
});

/** One form on a rendered page, as a browser without JavaScript would post it: its hidden fields. */
type PageForm = { fields: Record<string, string | string[]> };

/** A field seen again (several visit dates) posts every value, in page order, as a browser does. */
function add(fields: Record<string, string | string[]>, name: string, value: string) {
  const had = fields[name];
  fields[name] = had === undefined ? value : [...(Array.isArray(had) ? had : [had]), value];
}

const decode = (html: string) =>
  html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** The forms on a page whose fields include `field`, in page order. */
function formsWith(html: string, field: string): PageForm[] {
  const forms: PageForm[] = [];
  for (const [, body] of html.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/g)) {
    const fields: Record<string, string> = {};
    // A select posts its selected option, or its first, as a browser does.
    for (const [, attrs, options] of body!.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
      const name = /\bname="([^"]+)"/.exec(attrs!)?.[1];
      if (!name) continue;
      const all = [...options!.matchAll(/<option\b([^>]*)>/g)].map(([, o]) => o!);
      const chosen = all.find((o) => /\bselected\b/.test(o)) ?? all[0];
      add(fields, name, /\bvalue="([^"]*)"/.exec(chosen ?? '')?.[1]?.replace(/&amp;/g, '&') ?? '');
    }
    for (const [tag] of body!.matchAll(/<input\b[^>]*>/g)) {
      const name = /\bname="([^"]+)"/.exec(tag)?.[1];
      if (!name) continue;
      // An unchecked checkbox or radio posts nothing, as in a browser.
      if (/\btype="(?:checkbox|radio)"/.test(tag) && !/\bchecked\b/.test(tag)) continue;
      add(
        fields,
        name.replace(/&amp;/g, '&'),
        /\bvalue="([^"]*)"/.exec(tag)?.[1]?.replace(/&amp;/g, '&') ?? '',
      );
    }
    // A textarea posts its text, as a browser sends it.
    for (const [, attrs, text] of body!.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/g)) {
      const name = /\bname="([^"]+)"/.exec(attrs!)?.[1];
      if (name) add(fields, name, decode(text!));
    }
    if (field in fields && Object.keys(fields).some((k) => k.startsWith('$ACTION_ID_')))
      forms.push({ fields });
  }
  return forms;
}

/**
 * A draft's "Submit for verification" form: the one carrying only the report id. The draft page has
 * other forms with an id (a finding to add or remove, evidence to attach), each with fields of its own.
 */
const submitFormOf = (html: string) =>
  formsWith(html, 'id').find((f) =>
    Object.keys(f.fields).every((k) => k === 'id' || k === 'back' || k.startsWith('$ACTION_')),
  );

describe('end to end: a report from draft to the investor, through the portals', () => {
  const ADMIN = 3198;
  const INVESTOR = 3199;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investor = `http://127.0.0.1:${INVESTOR}`;
  let portals: Started[] = [];
  const alpha = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');

  beforeAll(async () => {
    portals = [startPortal('prudent-admin-portal', ADMIN), startPortal('investor-portal', INVESTOR)];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`${investor}/api/health`), 'investor-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Person) => {
    const res = await signIn(origin, user);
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
    for (const [k, v] of Object.entries({ ...form.fields, ...values }))
      for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    const res = await fetch(`${origin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin },
      body,
    });
    expect(res.status, `POST ${path}`).toBe(303);
    return new URL(res.headers.get('location')!, origin);
  };

  it('renders the dashboard from the API', async () => {
    const cookie = await as(admin, 'prudent-analyst');
    const home = await page(admin, cookie, '/');
    expect(home.status).toBe(200);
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
    const submitForm = submitFormOf((await page(admin, drafter, `/reports/${id}`)).html);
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

describe('reports complete: findings, evidence, edits and a correction, through the admin portal', () => {
  const ADMIN = 3217;
  const INVESTOR = 3191;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investor = `http://127.0.0.1:${INVESTOR}`;
  let portals: Started[] = [];
  const alpha = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');

  beforeAll(async () => {
    portals = [startPortal('prudent-admin-portal', ADMIN), startPortal('investor-portal', INVESTOR)];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`${investor}/api/health`), 'investor-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Person) => sessionCookie(await signIn(origin, user))!;
  const page = async (origin: string, cookie: string, path: string) => {
    const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: res.status, html: await res.text() };
  };
  /** Post a page's form: `values` override its fields; an array repeats a field, a Blob is a file. */
  const post = async (
    cookie: string,
    path: string,
    form: PageForm,
    values: Record<string, string | string[] | File> = {},
  ) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields))
      if (!(k in values)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    for (const [k, v] of Object.entries(values))
      for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    const res = await fetch(`${admin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin: admin },
      body,
    });
    expect(res.status, `POST ${path}`).toBe(303);
    return new URL(res.headers.get('location')!, admin);
  };
  const form = async (cookie: string, path: string, field: string, at = 0) => {
    const found = formsWith((await page(admin, cookie, path)).html, field)[at];
    expect(found, `a form with ${field} on ${path}`).toBeDefined();
    return found!;
  };
  const row = (id: string) =>
    owner.monitoringReport.findUniqueOrThrow({ where: { id }, include: { evidence: true } });
  const findingsOf = async (id: string) => (await row(id)).findings as { note: string }[];

  // A real PDF's first bytes: the API sniffs the content, not the name or the declared type.
  const PDF = new File(
    [new TextEncoder().encode('%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n')],
    'weighbridge.pdf',
    {
      type: 'application/pdf',
    },
  );

  it('records findings, evidence and edits on a draft, then corrects it once published', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const verifier = await as(admin, 'prudent-verifier');
    const investorA = await as(investor, 'investor-a');

    // 1. A draft.
    const drafted = await post(
      analyst,
      '/reports/new',
      await form(analyst, `/reports/new?transactionId=${alpha()}`, 'verifiedVolume'),
      {
        transactionId: alpha(),
        visitDate: '2026-12-22',
        siteLocation: 'Alpha warehouse, Kano',
        verifiedVolume: '95',
        summary: 'Counted after the second supplier delivered.',
      },
    );
    const id = drafted.pathname.split('/').pop()!;
    const at = `/reports/${id}`;

    // 2. Findings. A quantity with no unit is refused by the form, before the API is asked.
    const noUnit = await post(analyst, at, await form(analyst, at, 'finding.note'), {
      'finding.category': 'procurement',
      'finding.severity': 'medium',
      'finding.note': 'Declared more than delivered.',
      'finding.declaredQuantity': '100',
      'finding.unit': '',
    });
    expect(noUnit.searchParams.get('error')).toBe('invalid_finding');
    expect(await findingsOf(id)).toEqual([]);
    for (const [category, severity, note] of [
      ['storage', 'high', 'Damp along the north wall.'],
      ['procurement', 'medium', 'Declared 100 t; 95 t counted.'],
    ] as const) {
      const added = await post(analyst, at, await form(analyst, at, 'finding.note'), {
        'finding.category': category,
        'finding.severity': severity,
        'finding.note': note,
        ...(category === 'procurement'
          ? { 'finding.declaredQuantity': '100', 'finding.verifiedQuantity': '95', 'finding.unit': 't' }
          : {}),
      });
      expect(added.searchParams.get('notice')).toBe('finding_added');
    }
    expect(await findingsOf(id)).toEqual([
      { category: 'storage', severity: 'high', note: 'Damp along the north wall.' },
      {
        category: 'procurement',
        severity: 'medium',
        note: 'Declared 100 t; 95 t counted.',
        declaredQuantity: '100',
        verifiedQuantity: '95',
        unit: 't',
      },
    ]);

    // 3. Remove the first finding. The same form posted again would now point at the OTHER finding:
    //    it is refused, and nothing more is removed.
    const removeFirst = await form(analyst, at, 'index', 0);
    expect((await post(analyst, at, removeFirst)).searchParams.get('notice')).toBe('finding_removed');
    expect((await findingsOf(id)).map((f) => f.note)).toEqual(['Declared 100 t; 95 t counted.']);
    expect((await post(analyst, at, removeFirst)).searchParams.get('error')).toBe('stale_form');
    expect((await findingsOf(id)).map((f) => f.note)).toEqual(['Declared 100 t; 95 t counted.']);

    // 4. Evidence: a real PDF is stored; text dressed as a PDF is refused by the API's sniffing.
    const attached = await post(analyst, at, await form(analyst, at, 'kind'), {
      file: PDF,
      kind: 'document',
    });
    expect(attached.searchParams.get('notice')).toBe('evidence_attached');
    const fake = new File(['not a pdf at all'], 'fake.pdf', { type: 'application/pdf' });
    const refusedFile = await post(analyst, at, await form(analyst, at, 'kind'), {
      file: fake,
      kind: 'document',
    });
    expect(refusedFile.searchParams.get('error')).toBe('unsupported_media_type');
    const [evidence, ...more] = (await row(id)).evidence;
    expect(more).toEqual([]);
    expect(evidence!.fileName).toBe('weighbridge.pdf');

    // 5. Download, through the portal, as each person.
    const download = (origin: string, cookie?: string) =>
      fetch(`${origin}${at}/evidence/${evidence!.id}`, {
        headers: cookie ? { cookie } : {},
        redirect: 'manual',
      });
    const got = await download(admin, analyst);
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(new Uint8Array(await PDF.arrayBuffer()));
    expect(got.headers.get('content-type')).toBe('application/pdf');
    expect(got.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''weighbridge.pdf");
    expect(got.headers.get('content-security-policy')).toContain('sandbox');
    // A draft's evidence is Prudent's: the investor's portal does not have it; nobody signed out does.
    expect((await download(investor, investorA)).status).toBe(404);
    const anonymous = await download(admin);
    expect(new URL(anonymous.headers.get('location')!, admin).pathname).toBe('/sign-in');

    // 6. Edit the content. Findings and evidence stay as they were.
    const edit = await form(analyst, `${at}/edit`, 'periodStart');
    const outside = await post(analyst, `${at}/edit`, edit, { visitDate: ['2027-01-15'] });
    expect(outside.searchParams.get('error')).toBe('invalid_period');
    const saved = await post(analyst, `${at}/edit`, edit, {
      visitDate: ['2026-12-22', '2026-12-21', ''],
      verifiedVolume: '',
      summary: 'Two visits; the weighbridge was down on the second, so no volume is certified.',
      siteLocation: 'Alpha warehouse, Kano',
    });
    expect(saved.pathname).toBe(at);
    expect(saved.searchParams.get('notice')).toBe('report_updated');
    const r = await row(id);
    expect(r.visitDates.map((d) => d.toISOString().slice(0, 10))).toEqual(['2026-12-21', '2026-12-22']);
    expect(r.verifiedVolume).toBeNull();
    expect(r.summary).toMatch(/^Two visits/);
    expect((r.findings as unknown[]).length).toBe(1);
    expect(r.evidence.length).toBe(1);
    // The same page, saved again by someone who loaded it before that save: refused, the save stands.
    expect(edit.fields.expectedUpdatedAt).toBeTruthy();
    const stale = await post(analyst, `${at}/edit`, edit, {
      visitDate: ['2026-12-21'],
      summary: 'An older copy of the page, saved late.',
    });
    expect(stale.searchParams.get('error')).toBe('report_changed');
    expect((await row(id)).summary).toMatch(/^Two visits/);

    // 7. Submit and publish; now the investor may download the evidence.
    expect(
      (await post(analyst, at, submitFormOf((await page(admin, analyst, at)).html)!)).searchParams.get(
        'notice',
      ),
    ).toBe('report_submitted');
    const published = await post(verifier, at, await form(verifier, at, 'issuesFound'), {
      issuesFound: 'yes',
    });
    expect(published.searchParams.get('notice')).toBe('report_published');
    const asInvestor = await download(investor, investorA);
    expect(asInvestor.status).toBe(200);
    expect((await asInvestor.arrayBuffer()).byteLength).toBe(PDF.size);
    const investorView = await page(investor, investorA, at);
    expect(investorView.html).toContain('Declared 100 t; 95 t counted.');
    expect(investorView.html).not.toContain('Add a finding');

    // 8. A correction: a reason is required; then it is a new draft that carries the findings.
    const amend = await form(analyst, `${at}/amend`, 'amendmentReason');
    expect(
      (await post(analyst, `${at}/amend`, amend, { amendmentReason: ' ' })).searchParams.get('error'),
    ).toBe('reason_required');
    const corrected = await post(analyst, `${at}/amend`, amend, {
      amendmentReason: 'Weighbridge restored; the second visit is now certified.',
      verifiedVolume: '96',
    });
    expect(corrected.searchParams.get('notice')).toBe('report_amendment_created');
    const id2 = corrected.pathname.split('/').pop()!;
    const r2 = await row(id2);
    expect(r2).toMatchObject({
      status: 'draft',
      supersedesReportId: id,
      amendmentReason: 'Weighbridge restored; the second visit is now certified.',
    });
    expect(r2.verifiedVolume?.toString()).toBe('96');
    expect((r2.findings as { note: string }[]).map((f) => f.note)).toEqual(['Declared 100 t; 95 t counted.']);
    expect(r2.evidence).toEqual([]);
    // The same correction form posted again: one correction per report, so the API refuses it.
    expect(
      (await post(analyst, `${at}/amend`, amend, { amendmentReason: 'Again.' })).searchParams.get('error'),
    ).toBe('report_already_amended');
    expect(await owner.monitoringReport.count({ where: { tenantId: T, supersedesReportId: id } })).toBe(1);
    expect((await row(id)).status).toBe('published');

    // 9. Once the correction is published, the original is superseded and says where to read on.
    const at2 = `/reports/${id2}`;
    await post(analyst, at2, await form(analyst, at2, 'kind'), { file: PDF, kind: 'document' });
    await post(analyst, at2, submitFormOf((await page(admin, analyst, at2)).html)!);
    expect(
      (
        await post(verifier, at2, await form(verifier, at2, 'issuesFound'), { issuesFound: 'no' })
      ).searchParams.get('notice'),
    ).toBe('report_published');
    expect((await row(id)).status).toBe('superseded');
    const old = await page(investor, investorA, at);
    expect(old.html).toContain('A correction replaced this report');
    expect(old.html).toContain(`href="/reports/${id2}"`);
    const current = await page(investor, investorA, at2);
    expect(current.html).toContain('Corrects revision 1');
    expect(current.html).toContain('Weighbridge restored');
  });

  it('removes a finding another client wrote, and takes a file just under the 10 MB limit', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const drafted = await post(
      analyst,
      '/reports/new',
      await form(analyst, `/reports/new?transactionId=${alpha()}`, 'verifiedVolume'),
      {
        transactionId: alpha(),
        visitDate: '2026-12-23',
        siteLocation: 'Alpha warehouse, Kano',
        verifiedVolume: '95',
        summary: 'A visit to test the limits.',
      },
    );
    const id = drafted.pathname.split('/').pop()!;
    const at = `/reports/${id}`;

    // The API allows a unit with no quantity and 15 integer digits; the portal's entry form does
    // not. A finding written that way must still be removable from the page that shows it.
    await owner.monitoringReport.update({
      where: { id },
      data: {
        findings: [
          { category: 'storage', severity: 'low', note: 'Bags stacked.', unit: 'bag' },
          {
            category: 'other',
            severity: 'low',
            note: 'Big count.',
            verifiedQuantity: '123456789012345',
            unit: 'kg',
          },
        ],
      },
    });
    for (const at0 of [0, 0]) {
      const removed = await post(analyst, at, await form(analyst, at, 'index', at0));
      expect(removed.searchParams.get('notice')).toBe('finding_removed');
    }
    expect(await findingsOf(id)).toEqual([]);

    // A PDF of 10,400,000 bytes: under the API's 10 MiB, but over 10 MB once framed as multipart,
    // which Next's request proxy cut off by default.
    const big = new Uint8Array(10_400_000);
    big.set(new TextEncoder().encode('%PDF-1.4\n'));
    const attached = await post(analyst, at, await form(analyst, at, 'kind'), {
      file: new File([big], 'site-photos.pdf', { type: 'application/pdf' }),
      kind: 'document',
    });
    expect(attached.searchParams.get('notice')).toBe('evidence_attached');
    expect((await row(id)).evidence.map((e) => e.sizeBytes)).toEqual([10_400_000]);

    // Over the limit: refused in words by the form, not by Next's error page.
    const tooBig = await post(analyst, at, await form(analyst, at, 'kind'), {
      file: new File([new Uint8Array(12_000_000)], 'too-big.pdf', { type: 'application/pdf' }),
      kind: 'document',
    });
    expect(tooBig.searchParams.get('error')).toBe('file_too_large');
    expect((await row(id)).evidence.length).toBe(1);
  });
});

describe('alerts and recommendations: raised, answered and closed across the three portals', () => {
  const ADMIN = 3218;
  const INVESTOR = 3219;
  const INVESTEE = 3220;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investor = `http://127.0.0.1:${INVESTOR}`;
  const investee = `http://127.0.0.1:${INVESTEE}`;
  let portals: Started[] = [];
  const alpha = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');

  beforeAll(async () => {
    portals = [
      startPortal('prudent-admin-portal', ADMIN),
      startPortal('investor-portal', INVESTOR),
      startPortal('investee-portal', INVESTEE),
    ];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`${investor}/api/health`), 'investor-portal'),
      waitFor(httpOk(`${investee}/api/health`), 'investee-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Person) => sessionCookie(await signIn(origin, user))!;
  const page = async (origin: string, cookie: string, path: string) => {
    const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: res.status, html: await res.text() };
  };
  /** Post a page's form to its own portal, as a browser does: `values` fill or override its fields. */
  const post = async (
    origin: string,
    cookie: string,
    path: string,
    form: PageForm,
    values: Record<string, string> = {},
  ) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields))
      if (!(k in values)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    for (const [k, v] of Object.entries(values)) body.append(k, v);
    const res = await fetch(`${origin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin },
      body,
    });
    expect(res.status, `POST ${origin}${path}`).toBe(303);
    return new URL(res.headers.get('location')!, origin);
  };
  const form = async (origin: string, cookie: string, path: string, field: string, at = 0) => {
    const found = formsWith((await page(origin, cookie, path)).html, field)[at];
    expect(found, `a form with ${field} on ${origin}${path}`).toBeDefined();
    return found!;
  };
  const recs = () => owner.recommendation.findMany({ where: { tenantId: T }, orderBy: { createdAt: 'asc' } });
  const alerts = () => owner.riskAlert.findMany({ where: { tenantId: T } });

  it('raises a manual alert, answers it with a recommendation, and takes the investee response once', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const verifier = await as(admin, 'prudent-verifier');
    const investorA = await as(investor, 'investor-a');
    const investorB = await as(investor, 'investor-b');
    const alphaUser = await as(investee, 'alpha-user');
    const horizonUser = await as(investee, 'horizon-user');

    // 1. The analyst raises it from the transaction page's link, on the form that link opens.
    expect((await page(admin, analyst, `/transactions/${alpha()}`)).html).toContain(
      `/alerts/new?transactionId=${alpha()}`,
    );
    const newAlert = `/alerts/new?transactionId=${alpha()}`;
    const raiseForm = await form(admin, analyst, newAlert, 'title');
    expect(raiseForm.fields.transactionId).toEqual(expect.anything());
    const before = (await alerts()).length;
    // An empty account of what was seen is refused before the API is asked.
    expect(
      (
        await post(admin, analyst, newAlert, raiseForm, { transactionId: alpha(), title: 'x', detail: ' ' })
      ).searchParams.get('error'),
    ).toBe('missing_fields');
    const raised = await post(admin, analyst, newAlert, raiseForm, {
      transactionId: alpha(),
      title: 'Warehouse access refused at the visit',
      detail: 'The site manager would not open bay 3; stock there was not counted.',
      severity: 'high',
    });
    expect(raised.searchParams.get('notice')).toBe('alert_raised');
    const alertId = raised.pathname.split('/')[2]!;
    const alert = await owner.riskAlert.findUniqueOrThrow({ where: { id: alertId } });
    expect(alert).toMatchObject({
      transactionId: alpha(),
      rule: 'manual',
      status: 'open',
      severity: 'high',
      raisedByUserId: sampleUserId(T, 'prudent-analyst'),
      detail: 'The site manager would not open bay 3; stock there was not counted.',
    });
    expect((await alerts()).length).toBe(before + 1);

    // 2. A verifier sees the page say so, and the API refuses the same form posted anyway.
    expect((await page(admin, verifier, newAlert)).html).toContain('Your role cannot raise alerts');
    const refusedRaise = await post(admin, verifier, newAlert, raiseForm, {
      transactionId: alpha(),
      title: 'Not mine to raise',
      detail: 'A verifier tries.',
      severity: 'medium',
    });
    expect(refusedRaise.searchParams.get('error')).toBeTruthy();
    expect((await alerts()).length).toBe(before + 1);

    // 3. Both parties to the transaction see it, with what Prudent saw; the other investor does not.
    for (const [origin, cookie] of [
      [investor, investorA],
      [investee, alphaUser],
    ] as const) {
      expect((await page(origin, cookie, '/alerts')).html).toContain('Warehouse access refused at the visit');
      const detail = await page(origin, cookie, `/alerts/${alertId}`);
      expect(detail.status).toBe(200);
      expect(detail.html).toContain('stock there was not counted');
      // Seen, not acted on: only Prudent acknowledges and resolves (and the forms say so by absence).
      expect(formsWith(detail.html, 'note')).toHaveLength(0);
      expect(detail.html).toContain('Resolved');
    }
    expect((await page(investor, investorB, '/alerts')).html).not.toContain('Warehouse access refused');
    expect((await page(investor, investorB, `/alerts/${alertId}`)).status).toBe(404);
    expect((await page(investee, horizonUser, `/alerts/${alertId}`)).status).toBe(404);

    // 4. From the alert, the analyst asks the investee to act, linked to the alert.
    const recForm = await form(admin, analyst, `/alerts/${alertId}`, 'alertId');
    expect(recForm.fields.alertId).toBe(alertId);
    const recorded = await post(admin, analyst, `/alerts/${alertId}`, recForm, {
      title: 'Open bay 3 for a recount',
      detail: 'Give the monitor access to bay 3 within the week.',
      priority: 'high',
      responsible: 'investee',
      dueDate: '2027-01-08',
    });
    expect(recorded.searchParams.get('notice')).toBe('recommendation_added');
    const [rec] = (await recs()).filter((r) => r.alertId === alertId);
    expect(rec).toMatchObject({
      transactionId: alpha(),
      responsibleParty: 'investee',
      status: 'open',
      investeeResponse: null,
    });
    expect((await page(admin, analyst, `/alerts/${alertId}`)).html).toContain('Open bay 3 for a recount');

    // 5. Another investee's portal offers it nothing, and posting alpha's form from there is refused.
    expect((await page(investee, horizonUser, '/recommendations')).html).not.toContain('Open bay 3');
    const respondForm = await form(investee, alphaUser, '/recommendations', 'response');
    expect(respondForm.fields.id).toBe(rec!.id);
    expect(
      (
        await post(investee, horizonUser, '/recommendations', respondForm, { response: 'Not ours.' })
      ).searchParams.get('error'),
    ).toBeTruthy();
    expect(
      (await owner.recommendation.findUniqueOrThrow({ where: { id: rec!.id } })).investeeResponse,
    ).toBeNull();

    // 6. Alpha responds once. The same form replayed is refused and the first answer stands.
    const answered = await post(investee, alphaUser, '/recommendations', respondForm, {
      response: 'Bay 3 opens Monday; the keys are with our yard lead.',
    });
    expect(answered.searchParams.get('notice')).toBe('recommendation_answered');
    const replay = await post(investee, alphaUser, '/recommendations', respondForm, {
      response: 'Changed my mind.',
    });
    expect(replay.searchParams.get('error')).toBe('recommendation_already_answered');
    const after = await owner.recommendation.findUniqueOrThrow({ where: { id: rec!.id } });
    expect(after).toMatchObject({
      status: 'open',
      investeeResponse: 'Bay 3 opens Monday; the keys are with our yard lead.',
      respondedByUserId: sampleUserId(T, 'alpha-user'),
    });
    expect(formsWith((await page(investee, alphaUser, '/recommendations')).html, 'response')).toHaveLength(0);

    // 7. The investor and Prudent see the answer.
    expect((await page(investor, investorA, '/recommendations')).html).toContain('Bay 3 opens Monday');
    expect((await page(admin, analyst, '/recommendations')).html).toContain('Bay 3 opens Monday');
  });

  it('withdraws a recommendation only with a reason, and runs the alert rules for an administrator only', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const prudentAdmin = await as(admin, 'prudent-admin');
    const investorA = await as(investor, 'investor-a');

    // 1. A recommendation for Prudent itself, recorded on the transaction page.
    const txPage = `/transactions/${alpha()}`;
    const addForm = formsWith((await page(admin, analyst, txPage)).html, 'responsible').find(
      (f) => !('alertId' in f.fields),
    )!;
    expect(addForm).toBeDefined();
    await post(admin, analyst, txPage, addForm, {
      title: 'Re-weigh the March intake',
      detail: 'Weigh a sample at the Kano bridge.',
      priority: 'low',
      responsible: 'prudent',
    });
    const rec = (await recs()).find((r) => r.title === 'Re-weigh the March intake')!;
    expect(rec.status).toBe('open');

    // 2. Withdrawn without a reason: refused, still open. With one: withdrawn, the reason kept.
    const withdrawForm = formsWith((await page(admin, analyst, '/recommendations')).html, 'reason').find(
      (f) => f.fields.id === rec.id,
    )!;
    expect(withdrawForm).toBeDefined();
    expect(
      (await post(admin, analyst, '/recommendations', withdrawForm, { reason: '  ' })).searchParams.get(
        'error',
      ),
    ).toBe('reason_required');
    expect((await owner.recommendation.findUniqueOrThrow({ where: { id: rec.id } })).status).toBe('open');
    const withdrawn = await post(admin, analyst, '/recommendations', withdrawForm, {
      reason: 'The bridge certificate covers it.',
    });
    expect(withdrawn.searchParams.get('notice')).toBe('recommendation_withdrawn');
    expect(await owner.recommendation.findUniqueOrThrow({ where: { id: rec.id } })).toMatchObject({
      status: 'withdrawn',
      closureNote: 'The bridge certificate covers it.',
      closedByUserId: sampleUserId(T, 'prudent-analyst'),
    });
    // A second withdrawal of the same one is refused by the API, and nothing changes.
    expect(
      (await post(admin, analyst, '/recommendations', withdrawForm, { reason: 'Again.' })).searchParams.get(
        'error',
      ),
    ).toBe('recommendation_not_open');
    expect((await page(investor, investorA, '/recommendations?status=withdrawn')).html).toContain(
      'The bridge certificate covers it.',
    );

    // 3. A milestone already past due, which only the rules notice.
    const milestoneId = randomUUID();
    await owner.milestone.create({
      data: {
        id: milestoneId,
        tenantId: T,
        transactionId: alpha(),
        kind: 'activity',
        title: 'Fumigation certificate filed',
        dueDate: new Date('2026-12-01'),
        createdByUserId: sampleUserId(T, 'prudent-admin'),
      },
    });
    const overdue = async () =>
      (await alerts()).filter((a) => a.rule === 'milestone_overdue' && a.milestoneId === milestoneId);
    expect(await overdue()).toHaveLength(0);

    // 4. Only the administrator is offered "Run the rules now"; the analyst posting it is refused.
    const isRun = (f: PageForm) =>
      Object.keys(f.fields).every((k) => k === 'back' || k.startsWith('$ACTION_'));
    expect(formsWith((await page(admin, analyst, '/alerts')).html, 'back').filter(isRun)).toHaveLength(0);
    const runForm = formsWith((await page(admin, prudentAdmin, '/alerts')).html, 'back').find(isRun)!;
    expect(runForm).toBeDefined();
    expect((await post(admin, analyst, '/alerts', runForm)).searchParams.get('error')).toBeTruthy();
    expect(await overdue()).toHaveLength(0);

    // 5. The administrator runs them: one alert for the milestone, and a second run adds none.
    expect((await post(admin, prudentAdmin, '/alerts', runForm)).searchParams.get('notice')).toBe(
      'alert_rules_run',
    );
    expect(await overdue()).toHaveLength(1);
    await post(admin, prudentAdmin, '/alerts', runForm);
    expect(await overdue()).toHaveLength(1);
    expect((await page(admin, prudentAdmin, '/alerts')).html).toContain('Fumigation certificate filed');
  });
});

describe('milestones: set, revised, met by a published report, confirmed and final, across the portals', () => {
  const ADMIN = 3221;
  const INVESTOR = 3222;
  const INVESTEE = 3223;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investor = `http://127.0.0.1:${INVESTOR}`;
  const investee = `http://127.0.0.1:${INVESTEE}`;
  let portals: Started[] = [];
  // No other scenario in this file touches Horizon's transaction (term 15 Oct 2026 – 15 Apr 2027, ₦50m).
  const horizon = () => sampleTransactionId(T, 'TX-HORIZON-SOYBEANS');

  beforeAll(async () => {
    portals = [
      startPortal('prudent-admin-portal', ADMIN),
      startPortal('investor-portal', INVESTOR),
      startPortal('investee-portal', INVESTEE),
    ];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`${investor}/api/health`), 'investor-portal'),
      waitFor(httpOk(`${investee}/api/health`), 'investee-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Person) => sessionCookie(await signIn(origin, user))!;
  const page = async (origin: string, cookie: string, path: string) => {
    const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: res.status, html: await res.text() };
  };
  const post = async (cookie: string, path: string, form: PageForm, values: Record<string, string> = {}) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields))
      if (!(k in values)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    for (const [k, v] of Object.entries(values)) body.append(k, v);
    const res = await fetch(`${admin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin: admin },
      body,
    });
    expect(res.status, `POST ${path}`).toBe(303);
    return new URL(res.headers.get('location')!, admin);
  };
  const form = async (cookie: string, path: string, field: string) => {
    const found = formsWith((await page(admin, cookie, path)).html, field)[0];
    expect(found, `a form with ${field} on ${path}`).toBeDefined();
    return found!;
  };
  const milestones = () => owner.milestone.findMany({ where: { tenantId: T, transactionId: horizon() } });
  const milestone = (id: string) => owner.milestone.findUniqueOrThrow({ where: { id } });

  it('sets, revises, is met by a published report, confirms an activity, and refuses to change either after', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const verifier = await as(admin, 'prudent-verifier');
    const investorA = await as(investor, 'investor-a');
    const investorB = await as(investor, 'investor-b');
    const horizonUser = await as(investee, 'horizon-user');
    const alphaUser = await as(investee, 'alpha-user');

    // 1. The form refuses what the API refuses, in words, and writes nothing.
    const newPath = `/milestones/new?transactionId=${horizon()}`;
    const setForm = await form(analyst, newPath, 'kind');
    const base = { transactionId: horizon(), title: 'Procure 120 t of soybeans', dueDate: '2027-01-31' };
    for (const [values, error] of [
      [{ kind: 'repayment', targetAmount: '60,000,000' }, 'target_above_capital'],
      [{ kind: 'activity', dueDate: '2027-05-01' }, 'due_outside_term'],
      [{ kind: 'procurement', targetVolume: '120', targetAmount: '5' }, 'target_not_applicable'],
    ] as const)
      expect((await post(analyst, newPath, setForm, { ...base, ...values })).searchParams.get('error')).toBe(
        error,
      );
    expect(await milestones()).toHaveLength(0);

    // 2. A procurement milestone and an activity.
    const setP = await post(analyst, newPath, setForm, { ...base, kind: 'procurement', targetVolume: '120' });
    expect(setP.searchParams.get('notice')).toBe('milestone_set');
    const pid = setP.pathname.split('/')[2]!;
    expect(await milestone(pid)).toMatchObject({
      kind: 'procurement',
      status: 'open',
      dueDate: new Date('2027-01-31'),
    });
    expect((await milestone(pid)).targetVolume?.toString()).toBe('120');
    const setA = await post(analyst, newPath, setForm, {
      ...base,
      kind: 'activity',
      title: 'Warehouse fumigated',
      dueDate: '2027-01-15',
      description: 'Fumigation certificate seen on site.',
    });
    const aid = setA.pathname.split('/')[2]!;
    expect(await milestone(aid)).toMatchObject({ kind: 'activity', status: 'open', targetVolume: null });

    // 3. Both parties read them; the other investor and the other investee get a 404.
    for (const [origin, cookie] of [
      [investor, investorA],
      [investee, horizonUser],
    ] as const) {
      const detail = await page(origin, cookie, `/milestones/${pid}`);
      expect(detail.status).toBe(200);
      expect(detail.html).toContain('Nothing verified yet');
      expect(formsWith(detail.html, 'reason')).toHaveLength(0);
      expect((await page(origin, cookie, '/milestones')).html).toContain('Warehouse fumigated');
    }
    expect((await page(investor, investorB, `/milestones/${pid}`)).status).toBe(404);
    expect((await page(investee, alphaUser, `/milestones/${pid}`)).status).toBe(404);
    // A verifier reviews reports and does not set commitments: no form, and the API agrees.
    expect((await page(admin, verifier, newPath)).html).toContain('Your role cannot set milestones');
    expect(formsWith((await page(admin, verifier, `/milestones/${pid}`)).html, 'reason')).toHaveLength(0);
    expect(
      (
        await post(verifier, newPath, setForm, { ...base, kind: 'activity', title: 'Not mine' })
      ).searchParams.get('error'),
    ).toBe('forbidden');
    expect(await milestones()).toHaveLength(2);

    // 4. A revision sends only what changed; an unchanged form is refused.
    const editPath = `/milestones/${pid}/edit`;
    const edit = await form(analyst, editPath, 'reason');
    expect((await post(analyst, editPath, edit, { reason: 'No change' })).searchParams.get('error')).toBe(
      'nothing_changed',
    );
    const revised = await post(analyst, editPath, edit, {
      targetVolume: '100',
      reason: 'Revised plan: 100 t',
    });
    expect(revised.searchParams.get('notice')).toBe('milestone_revised');
    expect((await milestone(pid)).targetVolume?.toString()).toBe('100');

    // 5. A report verifying 130 t, drafted and submitted by the analyst, published by the verifier.
    const drafted = await post(
      analyst,
      '/reports/new',
      await form(analyst, `/reports/new?transactionId=${horizon()}`, 'verifiedVolume'),
      {
        transactionId: horizon(),
        visitDate: '2026-12-24',
        siteLocation: 'Horizon silo, Kaduna',
        verifiedVolume: '130',
        summary: 'Silo dipped and bags counted.',
      },
    );
    const reportId = drafted.pathname.split('/').pop()!;
    // A draft moves nothing (ADR-030 §1).
    expect((await page(investee, horizonUser, `/milestones/${pid}`)).html).toContain('Nothing verified yet');
    await post(
      analyst,
      `/reports/${reportId}`,
      submitFormOf((await page(admin, analyst, `/reports/${reportId}`)).html)!,
    );
    const publishForm = formsWith(
      (await page(admin, verifier, `/reports/${reportId}`)).html,
      'issuesFound',
    )[0]!;
    expect(
      (await post(verifier, `/reports/${reportId}`, publishForm, { issuesFound: 'no' })).searchParams.get(
        'notice',
      ),
    ).toBe('report_published');

    // 6. Met by data: the investee sees it achieved, though the stored row stays open (ADR-030 §2).
    const met = await page(investee, horizonUser, `/milestones/${pid}`);
    expect(met.html).toContain('100%');
    expect(met.html).toMatch(/on time/);
    expect((await milestone(pid)).status).toBe('open');

    // 7. Met, so it cannot be cancelled: the page offers only Revise, and a crafted cancel is refused.
    const metPage = (await page(admin, analyst, `/milestones/${pid}`)).html;
    expect(formsWith(metPage, 'reason')).toHaveLength(0);
    expect(metPage).toContain(`/milestones/${pid}/edit`);
    const cancelForm = await form(analyst, `/milestones/${aid}`, 'reason');
    const crafted = await post(analyst, `/milestones/${pid}`, cancelForm, { id: pid, reason: 'Not needed' });
    expect(crafted.searchParams.get('error')).toBe('milestone_met');
    expect(await milestone(pid)).toMatchObject({ status: 'open', cancelledAt: null });
    // A target set wrong stays correctable after it was met: raised to 150 t, 130 t no longer meets it.
    const raised = await post(analyst, editPath, await form(analyst, editPath, 'reason'), {
      targetVolume: '150',
      reason: 'The agreed volume was 150 t',
    });
    expect(raised.searchParams.get('notice')).toBe('milestone_revised');
    expect((await milestone(pid)).targetVolume?.toString()).toBe('150');
    expect((await page(investee, horizonUser, `/milestones/${pid}`)).html).toContain('87%');

    // 8. The activity is confirmed from the published report...
    const confirmForm = await form(analyst, `/milestones/${aid}`, 'reportId');
    const confirmed = await post(analyst, `/milestones/${aid}`, confirmForm, {
      reportId,
      note: 'Certificate dated 20 Dec.',
    });
    expect(confirmed.searchParams.get('notice')).toBe('milestone_confirmed');
    expect(await milestone(aid)).toMatchObject({
      status: 'achieved',
      achievedByReportId: reportId,
      achievedByUserId: sampleUserId(T, 'prudent-analyst'),
      achievementNote: 'Certificate dated 20 Dec.',
    });
    expect((await page(investee, horizonUser, `/milestones/${aid}`)).html).toContain(
      'Certificate dated 20 Dec.',
    );

    // 9. ...and cannot then be cancelled: the form posted anyway is refused, the row unchanged.
    expect(
      (
        await post(analyst, `/milestones/${aid}`, cancelForm, { reason: 'Changed our minds' })
      ).searchParams.get('error'),
    ).toBe('milestone_not_open');
    expect(await milestone(aid)).toMatchObject({ status: 'achieved', cancelledAt: null });
  });
});

describe('transactions complete: opened, repaid and reversed, corrected, closed, across the portals', () => {
  const ADMIN = 3224;
  const INVESTOR = 3225;
  const INVESTEE = 3226;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investor = `http://127.0.0.1:${INVESTOR}`;
  const investee = `http://127.0.0.1:${INVESTEE}`;
  let portals: Started[] = [];
  // A transaction of its own, opened here, so no other scenario's records stand in its way.
  const REF = `TX-E2E-MAIZE-${randomUUID().slice(0, 6).toUpperCase()}`;
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    portals = [
      startPortal('prudent-admin-portal', ADMIN),
      startPortal('investor-portal', INVESTOR),
      startPortal('investee-portal', INVESTEE),
    ];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`${investor}/api/health`), 'investor-portal'),
      waitFor(httpOk(`${investee}/api/health`), 'investee-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Person) => sessionCookie(await signIn(origin, user))!;
  const page = async (origin: string, cookie: string, path: string) => {
    const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: res.status, html: await res.text() };
  };
  const post = async (cookie: string, path: string, form: PageForm, values: Record<string, string> = {}) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields))
      if (!(k in values)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    for (const [k, v] of Object.entries(values)) body.append(k, v);
    const res = await fetch(`${admin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin: admin },
      body,
    });
    expect(res.status, `POST ${path}`).toBe(303);
    return new URL(res.headers.get('location')!, admin);
  };
  const form = async (cookie: string, path: string, field: string) => {
    const found = formsWith((await page(admin, cookie, path)).html, field)[0];
    expect(found, `a form with ${field} on ${path}`).toBeDefined();
    return found!;
  };
  const tx = () => owner.transaction.findFirstOrThrow({ where: { tenantId: T, reference: REF } });
  const repayments = async () =>
    owner.principalRepayment.findMany({
      where: { tenantId: T, transactionId: (await tx()).id },
      orderBy: { recordedAt: 'asc' },
    });
  // A reversal is a negative row naming the repayment it undoes (ADR-034), so the ledger sums.
  const outstanding = async () =>
    (await tx()).capitalDeployedKobo - (await repayments()).reduce((sum, r) => sum + r.amountKobo, 0n);

  it('#73: creates, records and reverses a repayment, amends the threshold, closes, and the investor sees it closed', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const prudentAdmin = await as(admin, 'prudent-admin');
    const investorA = await as(investor, 'investor-a');
    const investorB = await as(investor, 'investor-b');
    const meridianUser = await as(investee, 'meridian-user');

    // 1. Only Prudent opens transactions; the form refuses what the API refuses and writes nothing.
    expect((await page(admin, analyst, '/transactions')).html).toContain('href="/transactions/new"');
    expect((await page(investor, investorA, '/transactions')).html).not.toContain('/transactions/new');
    const openForm = await form(analyst, '/transactions/new', 'reference');
    const terms = {
      reference: REF,
      investeeOrganizationId: sampleOrgId(T, 'meridian'),
      investorOrganizationId: sampleOrgId(T, 'investor-a'),
      agreementReference: 'AGR-E2E-1',
      commodity: 'Maize',
      unit: 'tonne',
      capitalDeployed: '50,000,000',
      expectedVolume: '120',
      procurementPrice: '350,000',
      projectedSalePrice: '420,000',
      startDate: day(-30),
      maturityDate: day(180),
      threshold: '10',
    };
    for (const [values, error] of [
      [{ reference: 'tx e2e' }, 'invalid_reference'],
      [{ maturityDate: day(-31) }, 'maturity_before_start'],
      [{ investeeOrganizationId: sampleOrgId(T, 'investor-b') }, 'invalid_party'],
    ] as const)
      expect(
        (await post(analyst, '/transactions/new', openForm, { ...terms, ...values })).searchParams.get(
          'error',
        ),
      ).toBe(error);
    expect(await owner.transaction.count({ where: { tenantId: T, reference: REF } })).toBe(0);

    // 2. Opened: the money in kobo, the threshold in basis points, and the investor's access grant.
    const opened = await post(analyst, '/transactions/new', openForm, terms);
    expect(opened.searchParams.get('notice')).toBe('transaction_opened');
    const id = (await tx()).id;
    expect(opened.pathname).toBe(`/transactions/${id}`);
    expect(await tx()).toMatchObject({
      capitalDeployedKobo: 5_000_000_000n,
      deviationThresholdBps: 1000,
      status: 'active',
    });
    expect(
      await owner.transactionAccessGrant.findMany({ where: { tenantId: T, transactionId: id } }),
    ).toMatchObject([
      { investorOrgId: sampleOrgId(T, 'investor-a'), agreementReference: 'AGR-E2E-1', status: 'active' },
    ]);
    // The same reference again is refused.
    expect((await post(analyst, '/transactions/new', openForm, terms)).searchParams.get('error')).toBe(
      'reference_taken',
    );
    // The investor and the investee see it; another investor does not.
    expect((await page(investor, investorA, `/transactions/${id}`)).status).toBe(200);
    expect((await page(investor, investorB, `/transactions/${id}`)).status).toBe(404);
    expect((await page(investee, meridianUser, `/transactions/${id}`)).status).toBe(200);

    // 3. A ₦50m repayment settles it.
    const txPage = `/transactions/${id}?tab=repayments`;
    const record = await form(analyst, txPage, 'receivedOn');
    expect(
      (
        await post(analyst, txPage, record, {
          amount: '50,000,000',
          reference: 'RCPT-E2E-1',
          receivedOn: day(-1),
        })
      ).searchParams.get('notice'),
    ).toBe('repayment_recorded');
    expect(await outstanding()).toBe(0n);

    // 4. Only an administrator may reverse: the analyst is offered no form, and a crafted one is refused.
    const repaymentId = (await repayments())[0]!.id;
    expect(formsWith((await page(admin, analyst, txPage)).html, 'repaymentId')).toHaveLength(0);
    const reverse = await form(prudentAdmin, txPage, 'repaymentId');
    expect(reverse.fields.repaymentId).toBe(repaymentId);
    const reversal = { reference: 'REV-E2E-1', reason: 'Credited to the wrong account' };
    expect((await post(analyst, txPage, reverse, reversal)).searchParams.get('error')).toBe('forbidden');
    expect(await repayments()).toHaveLength(1);

    // 5. Reversed: a compensating row, never an edit, and the outstanding principal back to ₦50m.
    expect((await post(prudentAdmin, txPage, reverse, reversal)).searchParams.get('notice')).toBe(
      'repayment_reversed',
    );
    const rows = await repayments();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      amountKobo: -5_000_000_000n,
      reversesRepaymentId: repaymentId,
      reversalReason: reversal.reason,
    });
    expect(await outstanding()).toBe(5_000_000_000n);
    const shown = (await page(admin, prudentAdmin, txPage)).html;
    expect(shown).toContain('Credited to the wrong account');
    expect(formsWith(shown, 'repaymentId')).toHaveLength(0);
    // Reversing it again, from a form kept open, is refused and adds nothing.
    expect(
      (await post(prudentAdmin, txPage, reverse, { ...reversal, reference: 'REV-E2E-2' })).searchParams.get(
        'error',
      ),
    ).toBe('repayment_already_reversed');
    expect(await repayments()).toHaveLength(2);

    // 6. Terms: a threshold correction is recorded old and new; locked and conflicting changes say why.
    const amendPath = `/transactions/${id}/amend`;
    const amend = await form(analyst, amendPath, 'was.deviationThresholdBps');
    const change = (values: Record<string, string>) => post(analyst, amendPath, amend, values);
    expect((await change({ kind: 'correction', reason: 'x' })).searchParams.get('error')).toBe(
      'nothing_changed',
    );
    expect((await change({ kind: 'correction', threshold: '15' })).searchParams.get('error')).toBe(
      'reason_required',
    );
    expect(
      (await change({ kind: 'correction', reason: 'x', startDate: day(-20) })).searchParams.get('error'),
    ).toBe('transaction_term_locked');
    expect(
      (await change({ kind: 'correction', reason: 'x', maturityDate: day(-5) })).searchParams.get('error'),
    ).toBe('maturity_conflict');
    expect(await owner.transactionAmendment.count({ where: { tenantId: T, transactionId: id } })).toBe(0);
    const corrected = await change({
      kind: 'correction',
      reason: 'Agreed 15 %, entered 10 %',
      threshold: '15',
    });
    expect(corrected.searchParams.get('notice')).toBe('transaction_corrected');
    expect(corrected.searchParams.get('tab')).toBe('history');
    expect((await tx()).deviationThresholdBps).toBe(1500);
    expect(
      await owner.transactionAmendment.findMany({ where: { tenantId: T, transactionId: id } }),
    ).toMatchObject([{ kind: 'correction', changes: { deviationThresholdBps: { from: 1000, to: 1500 } } }]);
    const history = (await page(investor, investorA, `/transactions/${id}?tab=history`)).html;
    expect(history).toContain('Shortfall threshold');
    expect(history).toMatch(/10%.*→.*15%/);

    // 7. Close: not while principal is outstanding, and only by an administrator.
    const overview = `/transactions/${id}`;
    expect(formsWith((await page(admin, prudentAdmin, overview)).html, 'reason')).toHaveLength(0);
    expect((await page(admin, prudentAdmin, overview)).html).toContain('is still outstanding');
    expect(
      (
        await post(analyst, txPage, record, {
          amount: '50,000,000',
          reference: 'RCPT-E2E-2',
          receivedOn: day(-1),
        })
      ).searchParams.get('notice'),
    ).toBe('repayment_recorded');
    expect(await outstanding()).toBe(0n);
    expect(formsWith((await page(admin, analyst, overview)).html, 'reason')).toHaveLength(0);
    const close = await form(prudentAdmin, overview, 'reason');
    expect((await post(analyst, overview, close, { reason: 'Fully repaid' })).searchParams.get('error')).toBe(
      'forbidden',
    );
    expect((await tx()).status).toBe('active');
    expect(
      (await post(prudentAdmin, overview, close, { reason: 'Fully repaid' })).searchParams.get('notice'),
    ).toBe('transaction_closed');
    expect(await tx()).toMatchObject({ status: 'closed', closureReason: 'Fully repaid' });

    // 8. The investor sees it closed, read-only, its access ended by the closure; nothing changes it now.
    const seen = (await page(investor, investorA, overview)).html;
    expect(seen).toContain('Fully repaid');
    expect(seen).toContain('Closed on');
    expect((await page(investor, investorA, `${overview}?tab=history`)).html).toContain('at closure');
    expect((await page(admin, prudentAdmin, overview)).html).not.toContain(`${overview}/amend`);
    expect(
      (await change({ kind: 'correction', reason: 'late', threshold: '20' })).searchParams.get('error'),
    ).toBe('transaction_closed');
    expect((await tx()).deviationThresholdBps).toBe(1500);
  });
});

describe('organisations and people: recorded, verified, invited, joined and suspended, across the portals', () => {
  const ADMIN = 3227;
  const INVESTOR = 3228;
  const INVESTEE = 3229;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investee = `http://127.0.0.1:${INVESTEE}`;
  let portals: Started[] = [];
  const RUN = randomUUID().slice(0, 6).toUpperCase();
  const ORG = `Kano Grains ${RUN}`;
  const CAC = String(1_000_000 + Math.floor(Math.random() * 8_999_999));
  const BOLA = `bola.${RUN.toLowerCase()}@e2e.test`;

  beforeAll(async () => {
    portals = [
      startPortal('prudent-admin-portal', ADMIN),
      startPortal('investor-portal', INVESTOR),
      startPortal('investee-portal', INVESTEE),
    ];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`http://127.0.0.1:${INVESTOR}/api/health`), 'investor-portal'),
      waitFor(httpOk(`${investee}/api/health`), 'investee-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Person) => sessionCookie(await signIn(origin, user))!;
  const page = async (origin: string, cookie: string, path: string) => {
    const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: res.status, html: await res.text(), location: res.headers.get('location') };
  };
  const post = async (cookie: string, path: string, form: PageForm, values: Record<string, string> = {}) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields))
      if (!(k in values)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    for (const [k, v] of Object.entries(values)) body.append(k, v);
    const res = await fetch(`${admin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin: admin },
      body,
    });
    expect(res.status, `POST ${path}`).toBe(303);
    return new URL(res.headers.get('location')!, admin);
  };
  const form = async (
    cookie: string,
    path: string,
    field: string,
    pick: (f: PageForm) => boolean = () => true,
  ) => {
    const found = formsWith((await page(admin, cookie, path)).html, field).find(pick);
    expect(found, `a form with ${field} on ${path}`).toBeDefined();
    return found!;
  };
  const org = () => owner.organization.findFirstOrThrow({ where: { tenantId: T, name: ORG } });
  const invitations = (email: string) =>
    owner.invitation.findMany({ where: { tenantId: T, email }, orderBy: { createdAt: 'asc' } });
  /** No worker runs here, so the emailed link is still in its outbox payload. */
  const tokenFor = async (email: string) => {
    const rows = await owner.$queryRaw<{ link: string }[]>`
      SELECT envelope->'payload'->>'link' AS link FROM outbox_events
       WHERE event_type = 'invitation.email_requested' AND envelope->'payload'->>'to' = ${email}
       ORDER BY created_at DESC LIMIT 1`;
    return new URL(rows[0]!.link).searchParams.get('token')!;
  };

  it('#74: records and verifies an investee, invites a person who joins and signs in, and a suspension refuses their next request', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const prudentAdmin = await as(admin, 'prudent-admin');

    // 1. Recorded: the form refuses what the API refuses and writes nothing.
    const newForm = await form(analyst, '/organizations/new', 'registrationNumber');
    const fields = {
      type: 'investee',
      name: ORG,
      registrationType: 'RC',
      registrationNumber: CAC,
      address: '4 Bompai Road, Kano',
      commodities: 'Maize, sorghum',
    };
    for (const [values, error] of [
      [{ registrationType: '', registrationNumber: '' }, 'registration_invalid'],
      [{ registrationNumber: '123456789' }, 'registration_invalid'],
      [{ email: 'not-an-email' }, 'invalid_email'],
    ] as const)
      expect(
        (await post(analyst, '/organizations/new', newForm, { ...fields, ...values })).searchParams.get(
          'error',
        ),
      ).toBe(error);
    expect(await owner.organization.count({ where: { tenantId: T, name: ORG } })).toBe(0);
    // Earlier runs left organisations with similar names, so this first one is ticked as different.
    const created = await post(analyst, '/organizations/new', newForm, {
      ...fields,
      confirmDuplicate: 'yes',
    });
    expect(created.searchParams.get('notice')).toBe('organization_recorded');
    const id = (await org()).id;
    expect(created.pathname).toBe(`/organizations/${id}`);
    expect(await org()).toMatchObject({
      type: 'investee',
      status: 'active',
      registrationType: 'RC',
      registrationNumber: CAC,
      commodities: ['Maize', 'sorghum'],
    });
    // A near-identical name is held back until it is ticked as a different company.
    const twin = `${ORG} Limited`;
    const otherCac = String(Number(CAC) + 1);
    expect(newForm.fields.confirmDuplicate).toBeUndefined();
    expect(
      (
        await post(analyst, '/organizations/new', newForm, {
          ...fields,
          name: twin,
          registrationNumber: otherCac,
        })
      ).searchParams.get('error'),
    ).toBe('organization_possible_duplicate');
    expect(await owner.organization.count({ where: { tenantId: T, name: twin } })).toBe(0);
    // The same registration again is refused.
    expect(
      (
        await post(analyst, '/organizations/new', newForm, {
          ...fields,
          name: `${ORG} Two`,
          confirmDuplicate: 'yes',
        })
      ).searchParams.get('error'),
    ).toBe('registration_taken');

    // 2. Edited with a reason (only the change is sent), then checked against the register.
    const editPath = `/organizations/${id}/edit`;
    const edit = await form(analyst, editPath, 'was.name');
    expect((await post(analyst, editPath, edit, { reason: 'No change' })).searchParams.get('error')).toBe(
      'nothing_changed',
    );
    expect(
      (await post(analyst, editPath, edit, { tradingName: 'KG', reason: 'Trades as KG' })).searchParams.get(
        'notice',
      ),
    ).toBe('organization_updated');
    expect(await org()).toMatchObject({ tradingName: 'KG', name: ORG, registrationNumber: CAC });
    const orgPath = `/organizations/${id}`;
    const verify = await form(analyst, orgPath, 'reference');
    expect(
      (await post(analyst, orgPath, verify, { reference: `CAC-SEARCH-${RUN}` })).searchParams.get('notice'),
    ).toBe('organization_verified');
    expect((await org()).verificationReference).toBe(`CAC-SEARCH-${RUN}`);

    // 3. Only an administrator invites: the analyst sees no form, and a crafted one is refused.
    expect(
      formsWith((await page(admin, analyst, orgPath)).html, 'email').filter((f) => 'role' in f.fields),
    ).toHaveLength(0);
    const inviteForm = await form(prudentAdmin, orgPath, 'role', (f) => f.fields.organizationId === id);
    expect(inviteForm.fields.role).toBe('investee');
    const bola = { name: 'Bola Adeyemi', email: BOLA };
    expect((await post(analyst, orgPath, inviteForm, bola)).searchParams.get('error')).toBe('forbidden');
    expect(await invitations(BOLA)).toHaveLength(0);
    expect((await post(prudentAdmin, orgPath, inviteForm, bola)).searchParams.get('notice')).toBe(
      'invitation_sent',
    );
    expect(await invitations(BOLA)).toMatchObject([
      { status: 'pending', role: 'investee', organizationId: id },
    ]);
    expect((await post(prudentAdmin, orgPath, inviteForm, bola)).searchParams.get('error')).toBe(
      'invitation_pending',
    );

    // 4. Bola accepts through the investee portal's invite page and is signed in to her organisation.
    const token = await tokenFor(BOLA);
    expect((await fetch(`${investee}/invite?token=${encodeURIComponent(token)}`)).status).toBe(200);
    const password = `${RUN_PASSWORD}-bola`;
    const accepted = await fetch(`${investee}/auth/accept-invite`, {
      method: 'POST',
      redirect: 'manual',
      headers: { origin: investee },
      body: new URLSearchParams({ token, password, confirm: password }),
    });
    expect(accepted.headers.get('location')).toBe('/');
    const bolaCookie = sessionCookie(accepted)!;
    expect(bolaCookie).toBeDefined();
    const home = await page(investee, bolaCookie, '/organization');
    expect(home.status).toBe(200);
    expect(home.html).toContain(ORG);
    expect((await invitations(BOLA))[0]).toMatchObject({ status: 'accepted' });
    const membership = await owner.organizationMembership.findFirstOrThrow({
      where: { tenantId: T, organizationId: id },
    });
    expect(membership).toMatchObject({ role: 'investee', status: 'active' });

    // 5. Suspended by an administrator (not the analyst, and never yourself), with a reason.
    const memberForm = await form(
      prudentAdmin,
      orgPath,
      'to',
      (f) => f.fields.membershipId === membership.id,
    );
    const suspend = { to: 'suspend', reason: 'Left the company' };
    expect((await post(analyst, orgPath, memberForm, suspend)).searchParams.get('error')).toBe('forbidden');
    const own = await owner.organizationMembership.findFirstOrThrow({
      where: { tenantId: T, userId: sampleUserId(T, 'prudent-admin') },
    });
    expect(
      formsWith((await page(admin, prudentAdmin, '/team')).html, 'membershipId').filter(
        (f) => f.fields.membershipId === own.id,
      ),
    ).toHaveLength(0);
    expect(
      (await post(prudentAdmin, '/team', memberForm, { ...suspend, membershipId: own.id })).searchParams.get(
        'error',
      ),
    ).toBe('membership_self_change');
    expect((await post(prudentAdmin, orgPath, memberForm, suspend)).searchParams.get('notice')).toBe(
      'membership_suspended',
    );
    expect(
      await owner.organizationMembership.findUniqueOrThrow({ where: { id: membership.id } }),
    ).toMatchObject({
      status: 'suspended',
      statusReason: 'Left the company',
    });

    // 6. Her next request is refused, and so is a fresh sign-in.
    const next = await page(investee, bolaCookie, '/organization');
    expect(next.status).toBe(307);
    expect(new URL(next.location!, investee).pathname).toMatch(/^\/auth\/(expired|suspended)$/);
    const again = await signInForm(investee, { email: BOLA, password });
    expect(sessionCookie(again)).toBeUndefined();

    // 7. Organisation status: an administrator archives it once nothing it is party to is owed; then read-only.
    const statusForm = await form(prudentAdmin, orgPath, 'to', (f) => f.fields.id === id);
    expect(
      (await post(analyst, orgPath, statusForm, { to: 'archive', reason: 'Wound up' })).searchParams.get(
        'error',
      ),
    ).toBe('forbidden');
    expect(
      (await post(prudentAdmin, orgPath, statusForm, { to: 'archive', reason: 'Wound up' })).searchParams.get(
        'notice',
      ),
    ).toBe('organization_archived_now');
    expect((await org()).status).toBe('archived');
    expect((await page(admin, prudentAdmin, orgPath)).html).not.toContain(`${orgPath}/edit`);
    expect(
      (await post(analyst, editPath, edit, { tradingName: 'KG2', reason: 'late' })).searchParams.get('error'),
    ).toBe('organization_archived');
  });

  it('the Team page: Prudent staff, invitations resent and revoked, for an administrator only', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const prudentAdmin = await as(admin, 'prudent-admin');
    const email = `tunde.${RUN.toLowerCase()}@e2e.test`;

    const asAnalyst = await page(admin, analyst, '/team');
    expect(asAnalyst.status).toBe(200);
    expect(asAnalyst.html).toContain('Prudent Analyst');
    expect(formsWith(asAnalyst.html, 'email')).toHaveLength(0);

    // The member forms carry a role too; the invitation is the one with an email.
    const invite = await form(prudentAdmin, '/team', 'role', (f) => 'email' in f.fields);
    expect(
      (
        await post(prudentAdmin, '/team', invite, { name: 'Tunde', email, role: 'prudent_verifier' })
      ).searchParams.get('notice'),
    ).toBe('invitation_sent');
    expect(await invitations(email)).toMatchObject([{ status: 'pending', role: 'prudent_verifier' }]);
    const first = await tokenFor(email);

    const pending = '/team?status=pending';
    const row = (await invitations(email))[0]!.id;
    // Each open invitation has two forms carrying its id, Resend then Revoke.
    const [resend] = formsWith((await page(admin, prudentAdmin, pending)).html, 'id').filter(
      (f) => f.fields.id === row,
    );
    expect(resend).toBeDefined();
    expect((await post(prudentAdmin, pending, resend!)).searchParams.get('notice')).toBe('invitation_resent');
    expect(await tokenFor(email)).not.toBe(first);
    const revoke = formsWith((await page(admin, prudentAdmin, pending)).html, 'id').filter(
      (f) => f.fields.id === row,
    );
    expect(revoke).toHaveLength(2);
    expect((await post(prudentAdmin, pending, revoke[1]!)).searchParams.get('notice')).toBe(
      'invitation_revoked',
    );
    expect((await invitations(email))[0]).toMatchObject({ status: 'revoked' });
    // From a page kept open: revoking again is refused.
    expect((await post(prudentAdmin, pending, revoke[1]!)).searchParams.get('error')).toBe(
      'invitation_not_pending',
    );
    expect((await page(admin, prudentAdmin, '/team?status=revoked')).html).toContain(email);
  });
});

describe('market exposure and the audit trail: an action seen in both, and the chain verified', () => {
  const ADMIN = 3230;
  const INVESTOR = 3231;
  const INVESTEE = 3232;
  const admin = `http://127.0.0.1:${ADMIN}`;
  const investor = `http://127.0.0.1:${INVESTOR}`;
  const investee = `http://127.0.0.1:${INVESTEE}`;
  let portals: Started[] = [];
  // Maize has no price series, so the transaction opened here is one the exposure must list as not valued.
  const REF = `TX-E2E-AUDIT-${randomUUID().slice(0, 6).toUpperCase()}`;
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    portals = [
      startPortal('prudent-admin-portal', ADMIN),
      startPortal('investor-portal', INVESTOR),
      startPortal('investee-portal', INVESTEE),
    ];
    await Promise.all([
      waitFor(httpOk(`${admin}/api/health`), 'prudent-admin-portal'),
      waitFor(httpOk(`${investor}/api/health`), 'investor-portal'),
      waitFor(httpOk(`${investee}/api/health`), 'investee-portal'),
    ]);
  });
  afterAll(async () => {
    await Promise.all(portals.map((p) => p.stop()));
  });

  const as = async (origin: string, user: Person) => sessionCookie(await signIn(origin, user))!;
  const page = async (origin: string, cookie: string, path: string) => {
    const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: res.status, html: await res.text() };
  };
  const post = async (cookie: string, path: string, form: PageForm, values: Record<string, string> = {}) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(form.fields))
      if (!(k in values)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
    for (const [k, v] of Object.entries(values)) body.append(k, v);
    const res = await fetch(`${admin}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin: admin },
      body,
    });
    expect(res.status, `POST ${path}`).toBe(303);
    return new URL(res.headers.get('location')!, admin);
  };
  /** The audit pages for one type, following "Next entries" to the end, joined. */
  const auditPages = async (cookie: string, type: string) => {
    let path = `/audit?type=${encodeURIComponent(type)}`;
    let all = '';
    for (let n = 0; n < 50; n++) {
      const { status, html } = await page(admin, cookie, path);
      expect(status, path).toBe(200);
      all += html;
      const next = /href="(\/audit\?[^"]*after=\d+)"[^>]*>Next entries/.exec(html)?.[1];
      if (!next) return all;
      path = next.replaceAll('&amp;', '&');
    }
    throw new Error('the audit trail did not end within 50 pages');
  };

  it('#75: a transaction opened is in the exposure as not valued, in the audit trail, and the chain is intact', async () => {
    const analyst = await as(admin, 'prudent-analyst');
    const prudentAdmin = await as(admin, 'prudent-admin');
    const investorA = await as(investor, 'investor-a');
    const investorB = await as(investor, 'investor-b');
    const alphaUser = await as(investee, 'alpha-user');

    // 1. The market screens are in both monitoring portals; the audit trail only in the admin one.
    expect((await page(admin, analyst, '/')).html).toContain('href="/market"');
    expect((await page(admin, analyst, '/')).html).toContain('href="/audit"');
    expect((await page(investor, investorA, '/')).html).toContain('href="/market"');
    expect((await page(investor, investorA, '/')).html).not.toContain('href="/audit"');
    expect((await page(investee, alphaUser, '/')).html).not.toContain('href="/market"');

    // 2. Before: the book is valued from the seeded sample, and the new reference is nowhere.
    const before = await page(admin, analyst, '/market');
    expect(before.status).toBe(200);
    expect(before.html).toContain('Exposure by commodity');
    expect(before.html).toContain('Soybeans');
    expect(before.html).not.toContain(REF);
    expect(before.html).toContain('href="/market/imf-soybeans"');

    // 3. The action: Prudent opens a Maize transaction financed by investor A.
    const openForm = formsWith((await page(admin, analyst, '/transactions/new')).html, 'reference')[0]!;
    const opened = await post(analyst, '/transactions/new', openForm, {
      reference: REF,
      investeeOrganizationId: sampleOrgId(T, 'meridian'),
      investorOrganizationId: sampleOrgId(T, 'investor-a'),
      agreementReference: 'AGR-E2E-AUDIT',
      commodity: 'Maize',
      unit: 'tonne',
      capitalDeployed: '20,000,000',
      expectedVolume: '60',
      procurementPrice: '330,000',
      projectedSalePrice: '400,000',
      startDate: day(-10),
      maturityDate: day(120),
      threshold: '10',
    });
    expect(opened.searchParams.get('notice')).toBe('transaction_opened');
    const id = (await owner.transaction.findFirstOrThrow({ where: { tenantId: T, reference: REF } })).id;

    // 4. Market exposure: listed as not valued, with the API's reason, for Prudent and for the
    //    financing investor; another investor's exposure does not mention it.
    const after = (await page(admin, analyst, '/market')).html;
    expect(after).toContain(`href="/transactions/${id}"`);
    expect(after).toContain(REF);
    expect(after).toContain('No price series covers Maize.');
    const ownBook = await page(investor, investorA, '/market');
    expect(ownBook.status).toBe(200);
    expect(ownBook.html).toContain('The active transactions you finance');
    expect(ownBook.html).toContain(REF);
    expect((await page(investor, investorB, '/market')).html).not.toContain(REF);

    // 5. A series and its observations; an unknown series is a 404, not an empty page.
    const series = await page(admin, analyst, '/market/imf-soybeans');
    expect(series.status).toBe(200);
    expect(series.html).toContain('Observations');
    expect(series.html).toContain('International Monetary Fund');
    expect((await page(admin, analyst, '/market/no-such-series')).status).toBe(404);

    // 6. The audit trail: an analyst is told the trail is for administrators; the administrator
    //    finds the action's own entry, naming the transaction, its reference and who opened it.
    const refused = (await page(admin, analyst, '/audit')).html;
    expect(refused).toContain('Your role cannot read the audit trail');
    expect(refused).not.toContain('transaction.created');
    const entry = await owner.auditEvent.findFirstOrThrow({
      where: { tenantId: T, eventType: 'transaction.created', payload: { path: ['reference'], equals: REF } },
    });
    const trail = await auditPages(prudentAdmin, 'transaction.created');
    expect(trail).toContain(REF);
    expect(trail).toContain(id);
    expect(trail).toContain(entry.hash);
    expect(trail).not.toContain('transaction.closed</code>');
    // A filtered (or later) page does not re-hash the whole trail; it offers to.
    expect(trail).not.toContain('Chain intact');
    expect(trail).toContain('href="/audit?verify=1"');

    // 7. Verification re-walks the chain: intact, over every entry the tenant has.
    const verified = (await page(admin, prudentAdmin, '/audit')).html;
    expect(verified).toContain('Chain intact');
    const length = Number(/([\d,]+) entr(?:y|ies) re-hashed/.exec(verified)?.[1]?.replaceAll(',', ''));
    expect(length).toBe(await owner.auditEvent.count({ where: { tenantId: T } }));
  });
});
