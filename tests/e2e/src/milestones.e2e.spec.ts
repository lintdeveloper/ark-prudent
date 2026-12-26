import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Milestone, MilestoneSchema } from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, fieldCodes, runPasswordHash } from './session';

/**
 * Milestones end to end (ADR-030): the built API as a process, real sign-in, HTTP only, effects
 * read back through the API, the audit trail and the database's own guards.
 *
 * A HISTORY on Alpha (capital ₦100m, ₦20m already repaid): Prudent sets a procurement milestone
 * (100 t, already due), a repayment milestone (₦30m cumulative) and an activity. A draft report
 * moves nothing (A3); publishing 80 t moves procurement to 80%; an activity is confirmed only from a
 * published report; a ₦10m repayment meets the repayment milestone on its date; a reschedule is
 * recorded with its reason; achieved and cancelled are final. Investor B never sees any of it.
 *
 * "Overdue" depends on the API's clock, so due dates are set relative to the day the suite runs.
 */
const PORT = 3202;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T1 = randomUUID();
let api: Started;
let evidenceDir: string;
const client = apiClient(API);

const call = (key: SampleUserKey, path: string, init: RequestInit = {}) => client.as(T1, key, path, init);
const send = (key: SampleUserKey, method: string, path: string, body?: unknown) =>
  call(key, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const post = (key: SampleUserKey, path: string, body?: unknown) => send(key, 'POST', path, body);
const ALPHA = () => sampleTransactionId(T1, 'TX-ALPHA-SESAME');

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const TODAY = day(0);
const PAST = day(-10);
const FUTURE = day(30);

async function reportWith(volume: string, publish: boolean) {
  const drafted = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/reports`, {
    periodStart: '2026-12-01',
    periodEnd: '2026-12-20',
    visitDates: ['2026-12-18'],
    siteLocation: 'Dawanau grain market warehouse, Kano',
    summary: `Counted ${volume} t against 100 t expected.`,
    verifiedVolume: volume,
  });
  expect(drafted.status, JSON.stringify(drafted.body)).toBe(201);
  const id = drafted.body.id as string;
  if (publish) {
    expect((await post('prudent-analyst', `/v1/reports/${id}/submit`)).status).toBe(200);
    const res = await post('prudent-verifier', `/v1/reports/${id}/publish`, { issuesFound: true });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  return id;
}
const milestonesOn = async (key: SampleUserKey) => {
  const res = await call(key, `/v1/transactions/${ALPHA()}/milestones`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.items.map((i) => MilestoneSchema.parse(i));
};
const byTitle = (list: Milestone[], title: string) => list.find((m) => m.title === title)!;
const audit = async (eventType: string) =>
  owner.$queryRaw<{ payload: Record<string, unknown> }[]>`
    SELECT payload FROM audit_events WHERE tenant_id = ${T1}::uuid AND event_type = ${eventType} ORDER BY seq`;

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T1, `e2e-milestones-${T1.slice(0, 8)}`, { passwordHash });
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  evidenceDir = await mkdtemp(join(tmpdir(), 'e2e-milestones-'));
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-milestones-secret-0123456789abcdefghijklmn',
    AUTH_RATE_LIMIT_PER_IP: '10000',
    EVIDENCE_DIR: evidenceDir,
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
  const { rm } = await import('node:fs/promises');
  await rm(evidenceDir, { recursive: true, force: true });
});

const PROCURE = 'Procure 100 t of sesame';
const REPAY = 'Repay ₦30m of principal';
const OFFTAKE = 'Offtake contract signed';
let draftReportId: string;
let publishedReportId: string;

describe("Alpha's milestones, step by step", () => {
  it('only Prudent operators set milestones; the investee, an investor and a verifier cannot', async () => {
    const body = { kind: 'activity', title: 'x', dueDate: FUTURE };
    for (const key of ['alpha-user', 'investor-a', 'prudent-verifier'] as const)
      expect((await post(key, `/v1/transactions/${ALPHA()}/milestones`, body)).status, key).toBe(403);
  });

  it('refuses a target of the wrong kind, a date outside the term, and a repayment above the capital', async () => {
    const path = `/v1/transactions/${ALPHA()}/milestones`;
    const wrongKind = await post('prudent-analyst', path, {
      kind: 'activity',
      title: 'x',
      dueDate: FUTURE,
      targetVolume: '5',
    });
    expect(wrongKind.status).toBe(400);
    const outside = await post('prudent-analyst', path, {
      kind: 'activity',
      title: 'x',
      dueDate: '2027-04-01',
    });
    expect(outside.status).toBe(400);
    expect(fieldCodes(outside)).toEqual([['dueDate', 'invalid_value']]);
    const tooMuch = await post('prudent-analyst', path, {
      kind: 'repayment',
      title: 'x',
      dueDate: FUTURE,
      targetAmount: '10000000001',
    });
    expect(fieldCodes(tooMuch)).toEqual([['targetAmount', 'invalid_value']]);
    expect(await milestonesOn('prudent-admin')).toEqual([]);
  });

  it('sets three milestones; both parties see them with progress from verified figures only', async () => {
    const path = `/v1/transactions/${ALPHA()}/milestones`;
    for (const body of [
      { kind: 'procurement', title: PROCURE, dueDate: PAST, targetVolume: '100.000' },
      { kind: 'repayment', title: REPAY, dueDate: FUTURE, targetAmount: '3000000000' },
      { kind: 'activity', title: OFFTAKE, dueDate: FUTURE, description: 'Signed with a Kano processor' },
    ]) {
      const res = await post('prudent-analyst', path, body);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      MilestoneSchema.parse(res.body);
    }
    for (const key of ['investor-a', 'alpha-user', 'prudent-verifier'] as const) {
      const list = await milestonesOn(key);
      expect(
        list.map((m) => m.title),
        key,
      ).toEqual([PROCURE, REPAY, OFFTAKE]);
      expect(byTitle(list, PROCURE)).toMatchObject({
        status: 'overdue',
        target: { volume: '100', unit: 'tonne', amount: null },
        progress: { actual: null, progressBps: 0, basis: null },
      });
      // ₦20m already repaid of ₦30m: 66.66%, rounded down.
      expect(byTitle(list, REPAY)).toMatchObject({
        status: 'upcoming',
        target: { amount: '3000000000', currency: 'NGN' },
        progress: { actual: '2000000000', progressBps: 6666 },
        daysToDue: 30,
      });
      expect(byTitle(list, OFFTAKE)).toMatchObject({
        status: 'upcoming',
        description: 'Signed with a Kano processor',
      });
    }
    expect((await audit('milestone.set')).length).toBe(3);
  });

  it('Investor B and another investee never see them: 404 on the transaction, nothing in their lists', async () => {
    expect((await call('investor-b', `/v1/transactions/${ALPHA()}/milestones`)).status).toBe(404);
    expect((await call('meridian-user', `/v1/transactions/${ALPHA()}/milestones`)).status).toBe(404);
    const id = byTitle(await milestonesOn('prudent-admin'), PROCURE).id;
    expect((await call('investor-b', `/v1/milestones/${id}`)).status).toBe(404);
    expect((await call('investor-b', '/v1/milestones')).items).toEqual([]);
    expect((await call('investor-a', '/v1/milestones')).items.length).toBe(3);
  });

  it('a draft report moves nothing (A3); publishing 80 t moves procurement to 80%, still overdue', async () => {
    draftReportId = await reportWith('80', false);
    expect(byTitle(await milestonesOn('investor-a'), PROCURE).progress.actual).toBeNull();
    publishedReportId = await reportWith('80', true);
    const procure = byTitle(await milestonesOn('investor-a'), PROCURE);
    expect(procure).toMatchObject({
      status: 'overdue',
      progress: {
        actual: '80',
        progressBps: 8000,
        achievedOn: null,
        basis: { kind: 'report', report: { id: publishedReportId }, periodEnd: '2026-12-20' },
      },
    });
    const overdue = await call('alpha-user', '/v1/milestones?status=overdue');
    expect(overdue.items.map((m) => m.title)).toEqual([PROCURE]);
  });

  it('an activity is confirmed only from a published report; volume milestones are met by data', async () => {
    const list = await milestonesOn('prudent-admin');
    const offtake = byTitle(list, OFFTAKE).id;
    const fromDraft = await post('prudent-analyst', `/v1/milestones/${offtake}/achieve`, {
      reportId: draftReportId,
    });
    expect(fieldCodes(fromDraft)).toEqual([['reportId', 'invalid_value']]);
    const byHand = await post('prudent-analyst', `/v1/milestones/${byTitle(list, PROCURE).id}/achieve`, {
      reportId: publishedReportId,
    });
    expect(byHand.status).toBe(409);
    expect(byHand.body.code).toBe('milestone_met_by_data');

    const ok = await post('prudent-analyst', `/v1/milestones/${offtake}/achieve`, {
      reportId: publishedReportId,
      note: 'Contract seen at the visit',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(byTitle(await milestonesOn('investor-a'), OFFTAKE)).toMatchObject({
      status: 'achieved',
      progress: { achievedOn: '2026-12-20', late: false },
      confirmed: {
        by: { name: 'Prudent Analyst' },
        report: { id: publishedReportId },
        note: 'Contract seen at the visit',
      },
    });
    expect((await audit('milestone.achieved')).map((e) => e.payload.reportId)).toEqual([publishedReportId]);
  });

  it('a ₦10m repayment meets the repayment milestone on the day it was received, for both parties', async () => {
    const res = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/repayments`, {
      reference: 'RCPT-ALPHA-MS-1',
      amount: '1000000000',
      receivedOn: TODAY,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    for (const key of ['investor-a', 'alpha-user'] as const)
      expect(byTitle(await milestonesOn(key), REPAY), key).toMatchObject({
        status: 'achieved',
        progress: {
          actual: '3000000000',
          progressBps: 10000,
          achievedOn: TODAY,
          late: false,
          basis: { kind: 'repayment', repaymentId: res.body.id, receivedOn: TODAY },
        },
      });

    // Met by data, so it cannot be cancelled: a target the investee met never reads "cancelled"
    // (ADR-030, S1/session-28), though it is never stored as achieved.
    const repay = byTitle(await milestonesOn('prudent-admin'), REPAY).id;
    const cancelledBefore = (await audit('milestone.cancelled')).length;
    const cancel = await post('prudent-admin', `/v1/milestones/${repay}/cancel`, {
      reason: 'No longer needed',
    });
    expect(cancel.status).toBe(409);
    expect(cancel.body).toMatchObject({ code: 'milestone_met', meta: { status: 'achieved' } });
    expect(byTitle(await milestonesOn('alpha-user'), REPAY).status).toBe('achieved');
    expect((await audit('milestone.cancelled')).length).toBe(cancelledBefore);
  });

  it('a reschedule is recorded with its reason and old date; achieved and cancelled are final', async () => {
    const list = await milestonesOn('prudent-admin');
    const procure = byTitle(list, PROCURE).id;
    const revised = await send('prudent-admin', 'PATCH', `/v1/milestones/${procure}`, {
      dueDate: FUTURE,
      reason: 'Harvest delayed by late rains',
    });
    expect(revised.status, JSON.stringify(revised.body)).toBe(200);
    expect(MilestoneSchema.parse(revised.body)).toMatchObject({ status: 'upcoming', dueDate: FUTURE });
    expect((await audit('milestone.revised'))[0]!.payload).toMatchObject({
      changes: { dueDate: { from: PAST, to: FUTURE } },
      reason: 'Harvest delayed by late rains',
    });

    const again = await send('prudent-admin', 'PATCH', `/v1/milestones/${byTitle(list, OFFTAKE).id}`, {
      title: 'Renamed',
      reason: 'x',
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('milestone_not_open');

    const extra = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/milestones`, {
      kind: 'activity',
      title: 'Second warehouse lease',
      dueDate: FUTURE,
    });
    expect(extra.status).toBe(201);
    const extraId = MilestoneSchema.parse(extra.body).id;
    const cancelled = await post('prudent-admin', `/v1/milestones/${extraId}/cancel`, {
      reason: 'One warehouse is enough',
    });
    expect(cancelled.status).toBe(200);
    expect(MilestoneSchema.parse(cancelled.body)).toMatchObject({
      status: 'cancelled',
      cancelled: { by: { name: 'Prudent Administrator' }, reason: 'One warehouse is enough' },
    });
    expect(
      (await post('prudent-admin', `/v1/milestones/${extraId}/cancel`, { reason: 'again' })).status,
    ).toBe(409);
    const visible = await call('investor-a', '/v1/milestones?status=cancelled');
    expect(visible.items.map((m) => m.title)).toEqual(['Second warehouse lease']);
  });

  it('a milestone met by data stays revisable, so it never locks the term an amendment would shorten', async () => {
    const repay = byTitle(await milestonesOn('prudent-admin'), REPAY).id;
    const maturity = async () =>
      (await call('prudent-admin', `/v1/transactions/${ALPHA()}`)).body.maturityDate as string;
    const before = await maturity();
    // Revising a met milestone is allowed, with its reason audited: here its date moves later.
    const later = await send('prudent-admin', 'PATCH', `/v1/milestones/${repay}`, {
      dueDate: day(60),
      reason: 'Agreed a later repayment date',
    });
    expect(later.status, JSON.stringify(later.body)).toBe(200);
    expect(MilestoneSchema.parse(later.body)).toMatchObject({ status: 'achieved', dueDate: day(60) });

    // Still open in storage, it holds the term: a maturity before its due date is refused...
    const shorten = {
      kind: 'correction',
      reason: 'Maturity was entered wrong',
      changes: { maturityDate: day(45) },
    };
    const blocked = await post('prudent-admin', `/v1/transactions/${ALPHA()}/amendments`, shorten);
    expect(blocked.status).toBe(400);
    expect(JSON.stringify(blocked.body)).toContain(REPAY);
    expect(await maturity()).toBe(before);

    // ...and moving its date back inside, which a met milestone allows, lets the amendment through.
    const back = await send('prudent-admin', 'PATCH', `/v1/milestones/${repay}`, {
      dueDate: day(40),
      reason: 'Within the corrected term',
    });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    const amended = await post('prudent-admin', `/v1/transactions/${ALPHA()}/amendments`, shorten);
    expect(amended.status, JSON.stringify(amended.body)).toBe(201);
    expect(await maturity()).toBe(day(45));
  });
});

describe('the database refuses what the API refuses, for any writer', () => {
  it('no milestone is achieved from a draft, no volume milestone is marked, none is deleted', async () => {
    const fresh = await post('prudent-analyst', `/v1/transactions/${ALPHA()}/milestones`, {
      kind: 'activity',
      title: 'Insurance certificate',
      dueDate: FUTURE,
    });
    expect(fresh.status).toBe(201);
    const activity = { id: fresh.body.id as string };
    const [procure] = await owner.$queryRaw<{ id: string }[]>`
      SELECT id::text FROM milestones WHERE tenant_id = ${T1}::uuid AND kind = 'procurement' LIMIT 1`;
    const [user] = await owner.$queryRaw<
      { id: string }[]
    >`SELECT id::text FROM users WHERE tenant_id = ${T1}::uuid LIMIT 1`;
    await expect(owner.$executeRaw`
      UPDATE milestones SET status = 'achieved', achieved_by_report_id = ${draftReportId}::uuid,
             achieved_by_user_id = ${user!.id}::uuid, achieved_at = now()
       WHERE id = ${activity.id}::uuid`).rejects.toThrow(/published report/);
    await expect(owner.$executeRaw`
      UPDATE milestones SET status = 'achieved', achieved_by_report_id = ${publishedReportId}::uuid,
             achieved_by_user_id = ${user!.id}::uuid, achieved_at = now()
       WHERE id = ${procure!.id}::uuid`).rejects.toThrow(/milestones_achieved_fields/);
    await expect(owner.$executeRaw`DELETE FROM milestones WHERE id = ${procure!.id}::uuid`).rejects.toThrow();
  });
});
