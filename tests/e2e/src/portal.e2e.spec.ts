import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabaseClient, sampleUserEmail, seedSampleData } from '@ark-prudent/database';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, runPasswordHash } from './session';

/**
 * Each portal is started from its STANDALONE output (the deployable artefact), alone, and driven
 * over HTTP the way a browser drives it: the proxy turns a visitor away, the sign-in handler seals
 * a session cookie, and the next request with that cookie renders the member's own dashboard.
 *
 * Two modes (ADR-018). `demo` serves the sample book with no password, so it is driven end to end.
 * `api` signs in through the real API: proof that portal → API communication works through the
 * shared api-client. Its pages' data source is wired in the integration session, so in that mode
 * this suite stops at the session the API issued.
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
