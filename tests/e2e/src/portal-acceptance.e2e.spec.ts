import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleOrgId,
  sampleTransactionId,
  sampleUserEmail,
  seedSampleData,
} from '@ark-prudent/database';
import { type PageForm, formsWith, sessionCookie } from './portal-forms';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, apiClient, runPasswordHash } from './session';

/**
 * The portals' acceptance criteria (ARK-27, ARK-28, ARK-29), driven through the built API and the
 * three built portals over HTTP, as a browser without JavaScript drives them. Each asserts what a
 * person is SHOWN (or refused), and where a page changes something, what landed in the database.
 *
 * The report workflow of ARK-27 (draft → submit → maker-checker refusal → publish → the investor
 * sees it) is driven in portal.e2e.spec.ts and not repeated here.
 */
const API_PORT = 3237;
const API = `http://127.0.0.1:${API_PORT}`;
const ADMIN = 'http://127.0.0.1:3238';
const INVESTOR = 'http://127.0.0.1:3239';
const INVESTEE = 'http://127.0.0.1:3240';

const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
const client = apiClient(API);
const call = (key: SampleUserKey, path: string, init: RequestInit = {}) => client.as(T, key, path, init);
const tx = (ref: string) => sampleTransactionId(T, ref);
let processes: Started[] = [];

const startPortal = (name: string, origin: string): Started => {
  const entry = `apps/${name}/.next/standalone/apps/${name}/server.js`;
  if (!existsSync(`${REPO_ROOT}/${entry}`)) throw new Error(`${entry} missing: run \`pnpm build\``);
  return startProcess(entry, {
    APP_ENV: 'test',
    PORT: new URL(origin).port,
    HOSTNAME: '127.0.0.1',
    PRUDENT_API_URL: API,
  });
};

beforeAll(async () => {
  await seedSampleData(owner, T, `e2e-acceptance-${T.slice(0, 8)}`, {
    passwordHash: await runPasswordHash(),
  });
  const api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    EVIDENCE_DIR: await mkdtemp(join(tmpdir(), 'e2e-acceptance-evidence-')),
    PORT: String(API_PORT),
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-acceptance-secret-0123456789abcdefghijklm',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  processes = [api];
  await waitFor(httpOk(`${API}/health/live`), 'API');
  processes.push(
    startPortal('prudent-admin-portal', ADMIN),
    startPortal('investor-portal', INVESTOR),
    startPortal('investee-portal', INVESTEE),
  );
  await Promise.all([ADMIN, INVESTOR, INVESTEE].map((o) => waitFor(httpOk(`${o}/api/health`), o)));
});
afterAll(async () => {
  const [api, ...portals] = processes;
  await Promise.all(portals.map((p) => p.stop()));
  if (api) expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

/** Sign a seeded person in through a portal's own form; returns the session cookie. */
const as = async (origin: string, person: SampleUserKey) => {
  const res = await fetch(`${origin}/auth/sign-in`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin },
    body: new URLSearchParams({ email: sampleUserEmail(T, person), password: RUN_PASSWORD }),
  });
  expect(res.headers.get('location'), `${person} signs in`).toBe('/');
  return sessionCookie(res)!;
};

const page = async (origin: string, cookie: string, path: string) => {
  const res = await fetch(`${origin}${path}`, { headers: { cookie }, redirect: 'manual' });
  return { status: res.status, html: await res.text() };
};

/** A page's visible text, tags dropped and whitespace collapsed, for asserting what a person reads. */
const text = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

/** The hrefs on a page, decoded. */
const hrefs = (html: string) =>
  [...html.matchAll(/href="([^"]+)"/g)].map(([, h]) => h!.replace(/&amp;/g, '&'));

/** The transaction ids a page links to. */
const txLinks = (html: string) =>
  new Set(hrefs(html).flatMap((h) => /^\/transactions\/([0-9a-f-]{36})$/.exec(h)?.[1] ?? []));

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

describe('ARK-27: every list pages, and an empty list says so', () => {
  const TITLE = /Paging check (\d{2})/g;
  const titles = (html: string) => new Set([...text(html).matchAll(TITLE)].map(([, n]) => n!));

  it('shows an empty state on a list with nothing in it, on every portal', async () => {
    // The sample book has no recommendations, alerts, milestones or reports yet.
    const admin = await as(ADMIN, 'prudent-analyst');
    const investor = await as(INVESTOR, 'investor-a');
    const investee = await as(INVESTEE, 'alpha-user');
    const cases: [string, string, string, RegExp][] = [
      [ADMIN, admin, '/recommendations', /Nothing is open\./],
      [ADMIN, admin, '/recommendations?status=all', /None here\./],
      [ADMIN, admin, '/alerts', /No alerts Nothing needs attention\./],
      [ADMIN, admin, '/reports', /No reports/],
      [INVESTOR, investor, '/milestones', /No milestones/],
      [INVESTOR, investor, '/alerts', /No alerts/],
      [INVESTEE, investee, '/reports', /No reports/],
      [INVESTEE, investee, '/recommendations', /Nothing is open\./],
    ];
    for (const [origin, cookie, path, empty] of cases) {
      const res = await page(origin, cookie, path);
      expect(res.status, path).toBe(200);
      expect(text(res.html), `${origin}${path}`).toMatch(empty);
      // An empty list has one page: no pager.
      expect(res.html, path).not.toContain('aria-label="Pages"');
    }
  });

  it('pages a list of 26 in 25s, with every item on exactly one page and a filter link back to page 1', async () => {
    for (let i = 1; i <= 26; i++) {
      const res = await call('prudent-analyst', `/v1/transactions/${tx('TX-ALPHA-SESAME')}/recommendations`, {
        method: 'POST',
        body: JSON.stringify({
          title: `Paging check ${String(i).padStart(2, '0')}`,
          action: 'Confirm the warehouse receipt.',
          priority: 'medium',
          responsibleParty: 'prudent',
        }),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const admin = await as(ADMIN, 'prudent-analyst');

    const first = await page(ADMIN, admin, '/recommendations?status=all');
    expect(first.status).toBe(200);
    expect(text(first.html)).toContain('Showing 1–25 of 26');
    expect(text(first.html)).toContain('Page 1 of 2');
    const p1 = titles(first.html);
    expect(p1.size).toBe(25);
    // Next carries the filter; there is no Previous on the first page.
    expect(hrefs(first.html)).toContain('/recommendations?status=all&page=2');
    expect(first.html).not.toContain('rel="prev"');
    // The filter tabs count the whole list, not the page, and carry no page.
    expect(text(first.html)).toMatch(/All 26/);
    const filterNav = /<nav aria-label="Filter"[\s\S]*?<\/nav>/.exec(first.html)?.[0] ?? '';
    const filterLinks = hrefs(filterNav);
    expect(filterLinks).toContain('/recommendations?status=all');
    expect(filterLinks.filter((h) => /page=/.test(h))).toEqual([]);

    const second = await page(ADMIN, admin, '/recommendations?status=all&page=2');
    expect(text(second.html)).toContain('Showing 26–26 of 26');
    const p2 = titles(second.html);
    expect(p2.size).toBe(1);
    expect([...p2].filter((n) => p1.has(n))).toEqual([]);
    expect(new Set([...p1, ...p2]).size).toBe(26);
    // Previous goes back to page 1 and keeps the filter (read from the pager, not the Filter tabs).
    expect(/<a href="([^"]+)" rel="prev"/.exec(second.html)?.[1]?.replace(/&amp;/g, '&')).toBe(
      '/recommendations?status=all',
    );
    expect(second.html).not.toContain('rel="next"');

    // The transaction's own Activity tab pages too, over every event, the 26 new ones included.
    const alpha = `/transactions/${tx('TX-ALPHA-SESAME')}`;
    const tab1 = await page(ADMIN, admin, `${alpha}?tab=activity`);
    const total = Number(/Showing 1–25 of (\d+)/.exec(text(tab1.html))?.[1]);
    expect(total).toBeGreaterThan(25);
    const last = Math.ceil(total / 25);
    expect(hrefs(tab1.html)).toContain(`${alpha}?tab=activity&page=2`);
    const tabLast = await page(ADMIN, admin, `${alpha}?tab=activity&page=${last}`);
    expect(text(tabLast.html)).toContain(`Showing ${(last - 1) * 25 + 1}–${total} of ${total}`);

    // An action on a filtered list comes back to the same filtered page.
    const runRules = formsWith(
      (await page(ADMIN, await as(ADMIN, 'prudent-admin'), '/alerts?status=open')).html,
      'back',
    )[0];
    expect(runRules?.fields.back).toBe('/alerts?status=open');

    // A page past the end shows the last page, not an empty list.
    const past = await page(ADMIN, admin, '/recommendations?status=all&page=99');
    expect(text(past.html)).toContain('Page 2 of 2');
    expect(titles(past.html)).toEqual(p2);
  });
});

describe('ARK-28: the investor sees their own book and nothing else', () => {
  it('sees exactly their 2 transactions, and totals over those 2 only', async () => {
    const investor = await as(INVESTOR, 'investor-a');
    const list = await page(INVESTOR, investor, '/transactions');
    expect(list.status).toBe(200);
    expect(txLinks(list.html)).toEqual(new Set([tx('TX-ALPHA-SESAME'), tx('TX-HORIZON-SOYBEANS')]));
    expect(text(list.html)).toContain('2 transactions');
    expect(text(list.html)).not.toContain('TX-MERIDIAN-LITHIUM');

    // Alpha ₦100m (₦20m repaid) + Horizon ₦50m: ₦150m deployed, ₦20m repaid, ₦130m outstanding.
    const home = text((await page(INVESTOR, investor, '/')).html);
    expect(home).toMatch(/Outstanding exposure ₦130m/);
    expect(home).toMatch(/Deployed ₦150m/);
    expect(home).toMatch(/Repaid ₦20m/);
    expect(home).toMatch(/Transactions 2\b/);
    expect(home).not.toContain('TX-MERIDIAN-LITHIUM');
  });

  it("renders Investor B's transaction as not found, with none of its data", async () => {
    const investor = await as(INVESTOR, 'investor-a');
    // Investor B's own login sees it, so the refusal is about who asks, not a missing record.
    const b = await as(INVESTOR, 'investor-b');
    const meridian = tx('TX-MERIDIAN-LITHIUM');
    expect((await page(INVESTOR, b, `/transactions/${meridian}`)).status).toBe(200);
    for (const path of [`/transactions/${meridian}`, `/transactions/${meridian}?tab=reports`]) {
      const res = await page(INVESTOR, investor, path);
      expect(res.status, path).toBe(404);
      // The portal's own page, worded the same whether the record is missing or someone else's. A
      // not-found response carries its content in the React payload, so read the response, not text().
      expect(res.html, path).toContain('It may not exist, or it isn');
      expect(res.html, path).toContain('Back to the dashboard');
      expect(res.html, path).not.toContain('This page could not be found');
      expect(res.html, path).not.toContain('TX-MERIDIAN-LITHIUM');
      expect(res.html, path).not.toContain('Meridian Minerals');
      expect(res.html, path).not.toContain('Lithium');
    }
  });

  it('labels the market price with the freshness the API reports for it', async () => {
    const investor = await as(INVESTOR, 'investor-a');
    const api = await call('investor-a', `/v1/transactions/${tx('TX-ALPHA-SESAME')}/market`);
    expect(api.status).toBe(200);
    const status = (api.body as { price: { freshness: { status: 'current' | 'stale' } } }).price.freshness
      .status;
    const shown = text((await page(INVESTOR, investor, `/transactions/${tx('TX-ALPHA-SESAME')}`)).html);
    expect(shown).toContain('Market value');
    if (status === 'stale') expect(shown).toMatch(/Stale · /);
    else expect(shown).not.toMatch(/Stale · /);
    // Assessment §4 and A9: sesame has no free feed, and the transaction page says its price is simulated.
    expect((api.body as { price: { origin: string } }).price.origin).toBe('simulated');
    expect(shown).toContain('Simulated');
    expect(shown).toMatch(/Retrieved \d{1,2} \w{3} \d{4}, \d{2}:\d{2}:\d{2} WAT\./);
  });
});

describe('ARK-29: the investee sees only their own financing, and may change only their contact details', () => {
  const OTHERS = [
    'TX-HORIZON-SOYBEANS',
    'TX-MERIDIAN-LITHIUM',
    'Horizon Trading',
    'Meridian Minerals',
    'Investor B',
  ];

  it('sees no other investee, no other investor, and no view across the book', async () => {
    const investee = await as(INVESTEE, 'alpha-user');
    for (const path of ['/', '/transactions', '/activity', '/milestones', '/reports', '/organization']) {
      const res = await page(INVESTEE, investee, path);
      expect(res.status, path).toBe(200);
      for (const other of OTHERS) expect(text(res.html), `${path} shows ${other}`).not.toContain(other);
    }
    expect(txLinks((await page(INVESTEE, investee, '/transactions')).html)).toEqual(
      new Set([tx('TX-ALPHA-SESAME')]),
    );
    // A5: the investee sees which investor has access to its records, and under which agreement.
    const history = text(
      (await page(INVESTEE, investee, `/transactions/${tx('TX-ALPHA-SESAME')}?tab=history`)).html,
    );
    // The access card itself, not the header's "Sesame · Investor A": the grant, its agreement and status.
    expect(history).toMatch(/Investor A Agreement \S+ · from \d{1,2} \w{3} \d{4} Active/);
    // And, the only price it sees, the simulated sesame price is labelled simulated here too (A9).
    expect(text((await page(INVESTEE, investee, `/transactions/${tx('TX-ALPHA-SESAME')}`)).html)).toContain(
      'Simulated',
    );
    // Another investee's transaction is not found; the book-wide screens do not exist here.
    for (const path of [
      `/transactions/${tx('TX-HORIZON-SOYBEANS')}`,
      '/market',
      '/organizations',
      '/audit',
    ]) {
      const res = await page(INVESTEE, investee, path);
      expect(res.status, path).toBe(404);
      expect(res.html, path).toContain('It may not exist, or it isn');
      expect(res.html, path).not.toContain('This page could not be found');
    }
  });

  it('updates its contact details through the page, and the form offers nothing else', async () => {
    const investee = await as(INVESTEE, 'alpha-user');
    const alpha = sampleOrgId(T, 'alpha');
    const before = await owner.$queryRaw<
      { name: string; address: string | null; verified_at: Date | null }[]
    >`
      SELECT name, address, verified_at FROM organizations WHERE id = ${alpha}::uuid`;

    const shown = await page(INVESTEE, investee, '/organization');
    const [form] = formsWith(shown.html, 'email');
    expect(form, 'the contact form').toBeDefined();
    expect(
      Object.keys(form!.fields)
        .filter((k) => !k.startsWith('$ACTION') && k !== 'back')
        .sort(),
    ).toEqual(['email', 'phone']);

    const email = `ops-${T.slice(0, 8)}@alpha.example`;
    const to = await post(INVESTEE, investee, '/organization', form!, { email, phone: '+234 803 555 0199' });
    expect(to.pathname).toBe('/organization');
    expect(to.searchParams.get('notice')).toBe('contact_saved');
    const after = await owner.$queryRaw<
      {
        contact_email: string;
        contact_phone: string;
        name: string;
        address: string | null;
        verified_at: Date | null;
      }[]
    >`SELECT contact_email, contact_phone, name, address, verified_at FROM organizations WHERE id = ${alpha}::uuid`;
    expect(after[0]).toMatchObject({
      contact_email: email,
      contact_phone: '+234 803 555 0199',
      ...before[0],
    });
    // The form shows the saved values back.
    expect((await page(INVESTEE, investee, '/organization')).html).toContain(`value="${email}"`);
  });

  it('is refused every other change to an organisation, its own included, by the API behind the portal', async () => {
    const alpha = sampleOrgId(T, 'alpha');
    const horizon = sampleOrgId(T, 'horizon');
    const [membership] = await owner.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM organization_memberships
       WHERE tenant_id = ${T}::uuid AND organization_id = ${alpha}::uuid LIMIT 1`;
    const refused: [string, string, unknown][] = [
      ['POST', '/v1/organizations', { type: 'investee', name: 'Shadow Trading' }],
      ['PATCH', `/v1/organizations/${alpha}`, { name: 'Alpha Renamed' }],
      ['POST', `/v1/organizations/${alpha}/verify`, {}],
      ['POST', `/v1/organizations/${alpha}/suspend`, { reason: 'x' }],
      ['POST', `/v1/organizations/${alpha}/reactivate`, { reason: 'x' }],
      ['POST', `/v1/organizations/${alpha}/archive`, { reason: 'x' }],
      ['PATCH', `/v1/organizations/${horizon}/contact`, { email: 'x@horizon.example' }],
      ['PATCH', `/v1/memberships/${membership!.id}`, { role: 'investee_admin' }],
      ['POST', `/v1/memberships/${membership!.id}/suspend`, { reason: 'x' }],
      ['POST', `/v1/memberships/${membership!.id}/end`, { reason: 'x' }],
    ];
    for (const [method, path, body] of refused) {
      const res = await call('alpha-user', path, { method, body: JSON.stringify(body) });
      expect([403, 404], `${method} ${path} → ${res.status}`).toContain(res.status);
    }
    const rows = await owner.$queryRaw<
      { id: string; name: string; contact_email: string | null; status: string }[]
    >`
      SELECT id::text, name, contact_email, status FROM organizations WHERE id IN (${alpha}::uuid, ${horizon}::uuid)`;
    expect(rows.find((r) => r.id === alpha)).toMatchObject({ name: 'Alpha Commodities', status: 'active' });
    const after = await owner.$queryRaw<{ verified: boolean; orgs: bigint; membership: string }[]>`
      SELECT (SELECT verified_at IS NOT NULL FROM organizations WHERE id = ${alpha}::uuid) AS verified,
             (SELECT count(*) FROM organizations WHERE tenant_id = ${T}::uuid) AS orgs,
             (SELECT status FROM organization_memberships WHERE id = ${membership!.id}::uuid) AS membership`;
    expect(after[0]).toEqual({ verified: false, orgs: 6n, membership: 'active' });
    expect(rows.find((r) => r.id === horizon)?.contact_email).not.toBe('x@horizon.example');
  });
});
