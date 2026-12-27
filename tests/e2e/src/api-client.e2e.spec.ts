import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ContractViolationError,
  PrudentApiError,
  type PrudentApi,
  allPages,
  createPrudentApi,
  createPrudentClient,
} from '@ark-prudent/api-client';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  sampleUserEmail,
  seedSampleData,
} from '@ark-prudent/database';
import { z } from 'zod';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, runPasswordHash } from './session';

/**
 * The portals' API client (@ark-prudent/api-client), driven against the BUILT API with nothing
 * else: every call goes through `createPrudentApi`, so a wrong path, verb or response schema fails
 * here as a PrudentApiError or a ContractViolationError. Covers every read route for each role
 * that may call it, and the write paths a portal drives, asserting the effects.
 */
const PORT = 3212;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
let api: Started;
const ALPHA = () => sampleTransactionId(T, 'TX-ALPHA-SESAME');
const HORIZON = () => sampleTransactionId(T, 'TX-HORIZON-SOYBEANS');
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from('api client warehouse photo'),
]);

const sessions = new Map<SampleUserKey, PrudentApi>();
/** A client for a sample user, signed in through the client itself. */
async function as(key: SampleUserKey): Promise<PrudentApi> {
  const existing = sessions.get(key);
  if (existing) return existing;
  const session: { token?: string } = {};
  const client = createPrudentApi(
    createPrudentClient({ baseUrl: API, getAccessToken: () => session.token, timeoutMs: 15_000 }),
  );
  session.token = (
    await client.auth.signIn({ email: sampleUserEmail(T, key), password: RUN_PASSWORD })
  ).token;
  sessions.set(key, client);
  return client;
}
const anonymous = () => createPrudentApi(createPrudentClient({ baseUrl: API, timeoutMs: 15_000 }));
/** The error a call is refused with, or a failure if it succeeds. */
async function refusal(p: Promise<unknown>): Promise<{ status: number; code: string | undefined }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PrudentApiError) return { status: e.status, code: e.code };
    throw e;
  }
  throw new Error('expected a refusal');
}

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T, `e2e-client-${T.slice(0, 8)}`, { passwordHash });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-api-client-secret-0123456789abcdefghijklmn',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    ALERT_SWEEP_INTERVAL_SECONDS: '0',
    EVIDENCE_DIR: await mkdtemp(join(tmpdir(), 'e2e-client-evidence-')),
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('@ark-prudent/api-client against the built API', () => {
  it('signs in, reports health, and surfaces the error envelope', async () => {
    const health = await createPrudentClient({ baseUrl: API }).health();
    expect(health.status).toBe('ok');
    const bad = await refusal(
      anonymous().auth.signIn({ email: sampleUserEmail(T, 'investor-a'), password: `${RUN_PASSWORD}-not` }),
    );
    expect(bad).toEqual({ status: 401, code: 'invalid_credentials' });
    expect((await refusal(anonymous().me())).status).toBe(401);
    expect((await (await as('investor-a')).me()).organization.type).toBe('investor');
  });

  it("reads every list and detail a Prudent administrator's portal shows", async () => {
    const admin = await as('prudent-admin');
    const transactions = await admin.transactions.list();
    expect(transactions.items.map((t) => t.reference).sort()).toEqual([
      'TX-ALPHA-SESAME',
      'TX-HORIZON-SOYBEANS',
      'TX-MERIDIAN-LITHIUM',
    ]);
    const t = await admin.transactions.get(ALPHA());
    expect(t.reference).toBe('TX-ALPHA-SESAME');
    await admin.transactions.accessGrants(ALPHA());
    await admin.transactions.amendments(ALPHA());
    await admin.transactions.activity(ALPHA());
    await admin.transactions.repayments.list(ALPHA());
    await admin.transactions.market(ALPHA());
    await admin.exposure.book();
    await admin.exposure.market();
    const series = await admin.market.series();
    if (series[0]) await admin.market.observations(series[0].code);
    await admin.reports.list();
    await admin.reports.forTransaction(ALPHA());
    await admin.milestones.list();
    await admin.milestones.forTransaction(ALPHA());
    await admin.alerts.list({ status: 'open' });
    await admin.alerts.forTransaction(ALPHA());
    await admin.recommendations.list({ overdue: 'false' });
    await admin.recommendations.forTransaction(ALPHA());
    const orgs = await admin.organizations.list({ type: 'investor' });
    expect(orgs.items.map((o) => o.name).sort()).toEqual(['Investor A', 'Investor B']);
    await admin.organizations.get(orgs.items[0]!.id);
    await admin.organizations.memberships(orgs.items[0]!.id);
    await admin.invitations.list();
    expect((await admin.audit.list({ perPage: 5 })).perPage).toBe(5);
    expect((await admin.audit.verify()).intact).toBe(true);
  });

  it("reads an investor's and an investee's views, and refuses what their role may not see", async () => {
    const investor = await as('investor-a');
    const portfolio = await investor.exposure.portfolio();
    expect(portfolio.transactions.length).toBeGreaterThan(0);
    const mine = await investor.transactions.list();
    expect(mine.items.every((t) => t.investor.name === 'Investor A')).toBe(true);
    await investor.alerts.list();
    await investor.milestones.list();
    await investor.reports.list();
    await investor.recommendations.list();
    expect(await refusal(investor.exposure.book())).toMatchObject({ status: 403 });
    expect(await refusal(investor.audit.list())).toMatchObject({ status: 403 });

    const other = await as('investor-b');
    const theirs = new Set((await other.transactions.list()).items.map((t) => t.id));
    for (const t of mine.items) {
      expect(theirs.has(t.id)).toBe(false);
      expect(await refusal(other.transactions.get(t.id))).toMatchObject({ status: 404 });
    }
    const investee = await as('alpha-user');
    expect((await investee.transactions.list()).items.map((t) => t.reference)).toEqual(['TX-ALPHA-SESAME']);
    expect(await refusal(investee.transactions.get(HORIZON()))).toMatchObject({ status: 404 });
  });

  it('drives a repayment, its replay and its reversal, with the replay flag and the effect', async () => {
    const admin = await as('prudent-admin');
    const before = BigInt((await admin.transactions.get(ALPHA())).outstandingPrincipal);
    const paid = await admin.transactions.repayments.record(ALPHA(), {
      amount: '100000',
      receivedOn: '2026-12-20',
      reference: 'RCPT-CLIENT-1',
    });
    expect(paid.replayed).toBe(false);
    expect(BigInt(paid.data.transaction.outstandingPrincipal)).toBe(before - 100000n);
    const again = await admin.transactions.repayments.record(ALPHA(), {
      amount: '100000',
      receivedOn: '2026-12-20',
      reference: 'RCPT-CLIENT-1',
    });
    expect(again).toMatchObject({ replayed: true, data: { id: paid.data.id } });
    const reversed = await admin.transactions.repayments.reverse(ALPHA(), paid.data.id, {
      reference: 'REV-CLIENT-1',
      reason: 'Keyed twice',
    });
    expect(reversed.data).toMatchObject({
      kind: 'reversal',
      transaction: { outstandingPrincipal: String(before) },
    });
    const ledger = await admin.transactions.repayments.list(ALPHA());
    expect(ledger.items.find((r) => r.id === paid.data.id)?.reversedBy?.reference).toBe('REV-CLIENT-1');
    expect(
      await refusal(
        (await as('prudent-analyst')).transactions.repayments.reverse(ALPHA(), paid.data.id, {
          reference: 'REV-X',
          reason: 'No',
        }),
      ),
    ).toMatchObject({ status: 403 });
  });

  it('drives a report from draft to published, with evidence downloaded byte for byte', async () => {
    const analyst = await as('prudent-analyst');
    const draft = await analyst.reports.draft(ALPHA(), {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-20',
      visitDates: ['2026-12-18'],
      siteLocation: 'Kano warehouse',
      summary: 'Counted through the client.',
      findings: [],
      verifiedVolume: '50',
    });
    expect(draft.status).toBe('draft');
    const withEvidence = await analyst.reports.attachEvidence(
      draft.id,
      new Blob([new Uint8Array(JPEG)]),
      'bay-1.jpg',
      { kind: 'photo' },
    );
    const evidence = withEvidence.evidence[0]!;
    await analyst.reports.update(draft.id, { summary: 'Counted through the client, twice.' });
    expect((await analyst.reports.submit(draft.id)).status).toBe('submitted');
    const verifier = await as('prudent-verifier');
    expect((await verifier.reports.publish(draft.id, false)).status).toBe('published');

    const investor = await as('investor-a');
    const read = await investor.reports.get(draft.id);
    expect(read.summary).toBe('Counted through the client, twice.');
    const file = await investor.reports.evidenceContent(draft.id, evidence.id);
    expect(Buffer.from(file.bytes).equals(JPEG)).toBe(true);
    expect(createHash('sha256').update(file.bytes).digest('hex')).toBe(evidence.sha256);
    expect(file).toMatchObject({ contentType: 'image/jpeg', fileName: 'bay-1.jpg' });
  });

  it('drives milestones, alerts and recommendations through their lifecycles', async () => {
    const analyst = await as('prudent-analyst');
    const milestone = await analyst.milestones.set(HORIZON(), {
      kind: 'activity',
      title: 'Fumigate the store',
      dueDate: '2027-01-20',
    });
    await analyst.milestones.revise(milestone.id, {
      title: 'Fumigate the whole store',
      reason: 'Scope widened',
    });
    expect((await analyst.milestones.cancel(milestone.id, 'Done by the landlord')).status).toBe('cancelled');

    const alert = await analyst.alerts.raise(HORIZON(), {
      title: 'Roof leak',
      detail: 'Water over bay 2 on the last visit.',
      severity: 'medium',
    });
    expect((await (await as('investor-a')).alerts.get(alert.id)).title).toBe('Roof leak');
    expect((await analyst.alerts.acknowledge(alert.id, 'Seen')).status).toBe('acknowledged');
    expect((await analyst.alerts.resolve(alert.id, 'Repaired')).status).toBe('resolved');
    expect((await (await as('prudent-admin')).alerts.evaluate()).transactions).toBeGreaterThanOrEqual(0);

    const rec = await analyst.recommendations.record(HORIZON(), {
      title: 'Insure the stock',
      action: 'Take out warehouse insurance.',
      priority: 'medium',
      responsibleParty: 'investee',
      dueDate: '2027-01-15',
    });
    expect(
      (await (await as('horizon-user')).recommendations.respond(rec.id, 'Quote requested')).investeeResponse
        ?.text,
    ).toBe('Quote requested');
    expect((await analyst.recommendations.complete(rec.id, 'Policy seen')).status).toBe('done');
  });

  it('pages a list to the end with allPages, every item once', async () => {
    const admin = await as('prudent-admin');
    const all: string[] = [];
    for await (const entry of allPages((cursor) =>
      admin.audit.list({ perPage: 3, ...(cursor ? { cursor } : {}) }),
    ))
      all.push(entry.id);
    expect(all.length).toBeGreaterThan(3);
    expect(new Set(all).size).toBe(all.length);
    const one = await admin.transactions.list({ perPage: 1 });
    expect(one.items).toHaveLength(1);
    expect(one.nextCursor).not.toBeNull();
  });

  it('answers at the base URL with status true in the API envelope, not a 404', async () => {
    const res = await fetch(`${API}/`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      status: true,
      message: 'Prudent Monitoring API is running.',
      data: { service: 'prudent-platform' },
    });
  });

  it('refuses a response that does not match its contract', async () => {
    const client = createPrudentClient({ baseUrl: API });
    await expect(client.raw('/health/live', z.object({ nothing: z.literal('here') }))).rejects.toBeInstanceOf(
      ContractViolationError,
    );
  });
});
