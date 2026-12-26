import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MonitoringReportSchema } from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, fieldCodes, runPasswordHash } from './session';

/**
 * Monitoring reports end to end (ADR-026): the built API as a process, real sign-in, HTTP only.
 * The Alpha scenario from the brief: Prudent visits Alpha's sesame warehouse, finds 80 t of the
 * 100 t expected, and the report is drafted, evidenced, reviewed by a second person and published
 * to the investor who funded it, and to no one else.
 */
const PORT = 3198;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T1 = randomUUID();
const T2 = randomUUID();
let api: Started;
let evidenceDir: string;
const client = apiClient(API);

const call = (key: SampleUserKey, path: string, init: RequestInit = {}, tenantId = T1) =>
  client.as(tenantId, key, path, init);
const post = (key: SampleUserKey, path: string, body?: unknown) =>
  call(key, path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const ALPHA = () => sampleTransactionId(T1, 'TX-ALPHA-SESAME');
const report = (body: unknown) => MonitoringReportSchema.parse(body);

const CONTENT = {
  periodStart: '2026-12-01',
  periodEnd: '2026-12-20',
  visitDates: ['2026-12-18'],
  siteLocation: 'Dawanau grain market warehouse, Kano',
  summary: 'Procurement is behind plan: 80 t in store against 100 t expected.',
  verifiedVolume: '80',
  findings: [
    {
      category: 'procurement',
      severity: 'high',
      note: 'Bags counted in bays 1 to 4.',
      declaredQuantity: '100',
      verifiedQuantity: '80',
      unit: 'tonne',
    },
  ],
};
// A real JPEG header followed by filler: enough for the server to recognise it by its bytes.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('warehouse bay 3 photo')]);

function upload(
  key: SampleUserKey,
  reportId: string,
  bytes: Buffer,
  fields: Record<string, string> = { kind: 'photo' },
  name = 'bay-3.jpg',
) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(bytes)]), name);
  return call(key, `/v1/reports/${reportId}/evidence`, { method: 'POST', body: form });
}
async function draft(by: SampleUserKey = 'prudent-analyst', body: object = CONTENT) {
  const res = await post(by, `/v1/transactions/${ALPHA()}/reports`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return report(res.body);
}
async function publishedReport() {
  const r = await draft();
  expect((await post('prudent-analyst', `/v1/reports/${r.id}/submit`)).status).toBe(200);
  expect((await post('prudent-verifier', `/v1/reports/${r.id}/publish`, { issuesFound: true })).status).toBe(
    200,
  );
  return r;
}

beforeAll(async () => {
  const passwordHash = await runPasswordHash();
  await seedSampleData(owner, T1, `e2e-reports-${T1.slice(0, 8)}`, { passwordHash });
  await seedSampleData(owner, T2, `e2e-reports-${T2.slice(0, 8)}`, { passwordHash });
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  evidenceDir = await mkdtemp(join(tmpdir(), 'e2e-evidence-'));
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-reports-secret-0123456789abcdefghijklmnopq',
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

describe('the Alpha monitoring visit, from draft to the investor', () => {
  it('drafts, evidences, is returned with remarks, resubmitted and published by a second person', async () => {
    // Drafted by the analyst, with a readable reference and the finding as declared vs verified.
    const r = await draft();
    expect(r).toMatchObject({
      status: 'draft',
      revision: 1,
      reference: expect.stringMatching(/^PMR-\d{4}-\d{4}$/) as unknown,
      verifiedVolume: '80.000',
      unit: 'tonne',
      history: { createdBy: { name: expect.any(String) as unknown }, publishedBy: null },
    });

    // Evidence, recognised by its bytes and stored under its hash.
    const up = await upload('prudent-analyst', r.id, JPEG, {
      kind: 'photo',
      capturedAt: '2026-12-18T10:15:00+01:00',
      capturedAtSource: 'device',
      latitude: '12.0022',
      longitude: '8.5920',
      locationSource: 'device',
    });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const [evidence] = report(up.body).evidence;
    expect(evidence).toMatchObject({
      contentType: 'image/jpeg',
      size: JPEG.length,
      sha256: createHash('sha256').update(JPEG).digest('hex'),
      latitude: 12.0022,
      capturedAtSource: 'device',
    });

    // Submitted. Now nothing about it can change.
    expect((await post('prudent-analyst', `/v1/reports/${r.id}/submit`)).status).toBe(200);
    const edit = await call('prudent-analyst', `/v1/reports/${r.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ summary: 'changed' }),
    });
    expect([edit.status, edit.body.code]).toEqual([409, 'report_not_editable']);
    expect((await upload('prudent-analyst', r.id, JPEG)).body.code).toBe('report_not_editable');

    // The reviewer must say what needs changing.
    const blank = await post('prudent-verifier', `/v1/reports/${r.id}/return`, { remarks: '  ' });
    expect([blank.status, blank.body.code]).toEqual([400, 'validation_failed']);
    const returned = await post('prudent-verifier', `/v1/reports/${r.id}/return`, {
      remarks: 'Attach the warehouse receipt.',
    });
    expect(report(returned.body)).toMatchObject({
      status: 'draft',
      returns: [{ remarks: 'Attach the warehouse receipt.' }],
    });

    // Fixed by the admin, resubmitted; the admin then cannot be the one to publish it.
    await call('prudent-admin', `/v1/reports/${r.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ summary: `${CONTENT.summary} Receipt attached.` }),
    });
    expect((await post('prudent-analyst', `/v1/reports/${r.id}/submit`)).status).toBe(200);
    const own = await post('prudent-admin', `/v1/reports/${r.id}/publish`, { issuesFound: true });
    expect([own.status, own.body.code]).toEqual([403, 'maker_checker_required']);

    // The report names everyone who prepared it, so a portal can withhold "Publish" from them
    // before they try: the analyst who drafted, evidenced and submitted it, then the admin who
    // edited it, in that order. The verifier who returned it reviewed it and is not one of them.
    const prepared = report((await call('prudent-verifier', `/v1/reports/${r.id}`)).body);
    expect(prepared.contributors.map((c) => c.id)).toEqual([
      sampleUserId(T1, 'prudent-analyst'),
      sampleUserId(T1, 'prudent-admin'),
    ]);
    expect(prepared.contributors.every((c) => c.name.length > 0)).toBe(true);

    // Published by the verifier, who attests that the review found issues.
    const pub = await post('prudent-verifier', `/v1/reports/${r.id}/publish`, { issuesFound: true });
    expect(pub.status).toBe(200);
    expect(report(pub.body)).toMatchObject({
      status: 'published',
      history: { issuesFound: true, publishedBy: { name: expect.any(String) as unknown } },
    });

    // Every step is in the audit trail, in order.
    const events = await owner.$queryRaw<{ event_type: string }[]>`
      SELECT event_type FROM audit_events WHERE tenant_id = ${T1}::uuid AND payload->>'reportId' = ${r.id} ORDER BY seq`;
    expect(events.map((e) => e.event_type)).toEqual([
      'monitoring_report.drafted',
      'monitoring_report.evidence_added',
      'monitoring_report.submitted',
      'monitoring_report.returned',
      'monitoring_report.edited',
      'monitoring_report.submitted',
      'monitoring_report.published',
      // 80 t of 100 t breaches Alpha's 10% threshold, so publishing raises the alert (ADR-027, A2).
      'alert.raised',
    ]);

    // Investor A, who funded Alpha, reads it with its evidence but without Prudent's review notes.
    const seen = await call('investor-a', `/v1/reports/${r.id}`);
    expect(seen.status).toBe(200);
    expect(report(seen.body)).toMatchObject({
      status: 'published',
      returns: [],
      contributors: [],
      evidence: [{ id: evidence!.id }],
    });
    const file = await client.raw(T1, 'investor-a', `/v1/reports/${r.id}/evidence/${evidence!.id}/content`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/jpeg');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('cache-control')).toBe('private, no-store');
    expect(file.headers.get('content-disposition')).toMatch(/^attachment;/);
    const bytes = Buffer.from(await file.arrayBuffer());
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(evidence!.sha256);

    // Alpha sees its own report. Investor B, who did not fund Alpha, sees nothing at all.
    expect((await call('alpha-user', `/v1/reports/${r.id}`)).status).toBe(200);
    expect((await call('investor-b', `/v1/reports/${r.id}`)).status).toBe(404);
    const download = await client.raw(
      T1,
      'investor-b',
      `/v1/reports/${r.id}/evidence/${evidence!.id}/content`,
    );
    expect(download.status).toBe(404);
  });
});

describe('who sees what', () => {
  it('refuses an edit made from a stale read, so two editors cannot overwrite each other', async () => {
    const r = await draft();
    const patch = (body: object, by: SampleUserKey = 'prudent-analyst') =>
      call(by, `/v1/reports/${r.id}`, { method: 'PATCH', body: JSON.stringify(body) });
    const finding = (note: string) => ({ category: 'storage', severity: 'low', note });
    // Two people read the draft at the same moment; both mean to add a finding to what they read.
    const seen = r.updatedAt;
    const first = await patch({ findings: [finding('Roof leak.')], expectedUpdatedAt: seen });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await patch(
      { findings: [finding('Wet bags.')], expectedUpdatedAt: seen },
      'prudent-admin',
    );
    expect([second.status, second.body.code]).toEqual([409, 'report_changed']);
    // The first person's finding survived; the second read again and adds to it.
    let row = await owner.monitoringReport.findUniqueOrThrow({ where: { id: r.id } });
    expect((row.findings as { note: string }[]).map((f) => f.note)).toEqual(['Roof leak.']);
    const fresh = report(first.body);
    const retry = await patch(
      { findings: [finding('Roof leak.'), finding('Wet bags.')], expectedUpdatedAt: fresh.updatedAt },
      'prudent-admin',
    );
    expect(retry.status).toBe(200);
    row = await owner.monitoringReport.findUniqueOrThrow({ where: { id: r.id } });
    expect((row.findings as { note: string }[]).map((f) => f.note)).toEqual(['Roof leak.', 'Wet bags.']);
    // A precondition alone is not a change.
    expect((await patch({ expectedUpdatedAt: report(retry.body).updatedAt })).status).toBe(400);
  });

  it('keeps drafts from investors and investees: not in the list, 404 when asked by id', async () => {
    const d = await draft();
    const p = await publishedReport();
    const list = await call('investor-a', `/v1/transactions/${ALPHA()}/reports`);
    expect(list.items.map((x) => x.id)).toContain(p.id);
    expect(list.items.map((x) => x.id)).not.toContain(d.id);
    expect((await call('investor-a', `/v1/reports/${d.id}`)).status).toBe(404);
    expect((await call('alpha-user', `/v1/reports/${d.id}`)).status).toBe(404);
    expect((await call('prudent-verifier', `/v1/reports/${d.id}`)).status).toBe(200);
  });

  it("never serves a draft's evidence to a party, by its own report or through a published one (S1/session-20)", async () => {
    const d = await draft();
    const [draftEvidence] = report((await upload('prudent-analyst', d.id, JPEG)).body).evidence;
    const p = await draft();
    const [publishedEvidence] = report((await upload('prudent-analyst', p.id, JPEG)).body).evidence;
    expect((await post('prudent-analyst', `/v1/reports/${p.id}/submit`)).status).toBe(200);
    expect(
      (await post('prudent-verifier', `/v1/reports/${p.id}/publish`, { issuesFound: false })).status,
    ).toBe(200);
    const content = (key: SampleUserKey, reportId: string, evidenceId: string) =>
      client.raw(T1, key, `/v1/reports/${reportId}/evidence/${evidenceId}/content`).then((r) => r.status);

    // Not vacuous: the draft's file exists and Prudent can read it; the published file reaches parties.
    expect(await content('prudent-verifier', d.id, draftEvidence!.id)).toBe(200);
    expect(await content('investor-a', p.id, publishedEvidence!.id)).toBe(200);
    expect(await content('alpha-user', p.id, publishedEvidence!.id)).toBe(200);
    for (const party of ['investor-a', 'alpha-user'] as const) {
      // The draft's evidence by its own report: as if neither existed.
      expect(await content(party, d.id, draftEvidence!.id), party).toBe(404);
      // ... nor by pairing a published report the party CAN see with the draft's evidence id.
      expect(await content(party, p.id, draftEvidence!.id), party).toBe(404);
    }
  });

  it('lets no one outside Prudent write, and keeps reviewers and preparers apart', async () => {
    expect((await post('investor-a', `/v1/transactions/${ALPHA()}/reports`, CONTENT)).status).toBe(403);
    expect((await post('prudent-verifier', `/v1/transactions/${ALPHA()}/reports`, CONTENT)).status).toBe(403);
    const r = await draft();
    await post('prudent-analyst', `/v1/reports/${r.id}/submit`);
    expect(
      (await post('prudent-analyst', `/v1/reports/${r.id}/publish`, { issuesFound: false })).status,
    ).toBe(403);
  });

  it('keeps tenants apart: another book cannot reach this report', async () => {
    const p = await publishedReport();
    expect((await call('prudent-admin', `/v1/reports/${p.id}`, {}, T2)).status).toBe(404);
    expect((await post('prudent-analyst', `/v1/transactions/${ALPHA()}/reports`, CONTENT)).status).toBe(201);
    const other = await client.as(T2, 'prudent-analyst', `/v1/transactions/${ALPHA()}/reports`, {
      method: 'POST',
      body: JSON.stringify(CONTENT),
    });
    expect(other.status).toBe(404);
  });
});

describe('evidence uploads', () => {
  it('refuses a file over 10 MB with 413 and a file that is not a PDF or image with 415', async () => {
    const r = await draft();
    const big = Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]);
    const tooBig = await upload('prudent-analyst', r.id, big);
    expect([tooBig.status, tooBig.body.code]).toEqual([413, 'payload_too_large']);
    const exe = await upload(
      'prudent-analyst',
      r.id,
      Buffer.from('MZ\x90\x00 program'),
      { kind: 'photo' },
      'photo.jpg',
    );
    expect([exe.status, exe.body.code]).toEqual([415, 'unsupported_media_type']);
    const none = await call('prudent-analyst', `/v1/reports/${r.id}/evidence`, {
      method: 'POST',
      body: (() => {
        const f = new FormData();
        f.append('kind', 'photo');
        return f;
      })(),
    });
    expect([none.status, fieldCodes(none)]).toEqual([400, [['file', 'required']]]);
    const half = await upload('prudent-analyst', r.id, JPEG, { kind: 'photo', latitude: '12' });
    expect(half.status).toBe(400);
    expect(report((await call('prudent-analyst', `/v1/reports/${r.id}`)).body).evidence).toEqual([]);
  });
});

describe('evidence file names', () => {
  it('keeps a non-ASCII file name intact, in the report and in the download header', async () => {
    const r = await draft();
    const up = await upload('prudent-analyst', r.id, JPEG, { kind: 'photo' }, 'réçu-entrepôt 3.jpg');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const [evidence] = report(up.body).evidence;
    expect(evidence!.fileName).toBe('réçu-entrepôt 3.jpg');
    const file = await client.raw(
      T1,
      'prudent-analyst',
      `/v1/reports/${r.id}/evidence/${evidence!.id}/content`,
    );
    expect(file.headers.get('content-disposition')).toBe(
      `attachment; filename*=UTF-8''${encodeURIComponent('réçu-entrepôt 3.jpg')}`,
    );
  });
});

describe('amendments', () => {
  it('publishes a correction as the next revision, which supersedes the original, once', async () => {
    const original = await publishedReport();
    const amend = await post('prudent-admin', `/v1/transactions/${ALPHA()}/reports`, {
      ...CONTENT,
      verifiedVolume: '85',
      supersedesReportId: original.id,
      amendmentReason: 'Recount after bays 5 and 6 were opened.',
    });
    expect(amend.status, JSON.stringify(amend.body)).toBe(201);
    const amendment = report(amend.body);
    expect(amendment).toMatchObject({
      reference: original.reference,
      revision: 2,
      supersedesReportId: original.id,
      status: 'draft',
    });

    const again = await post('prudent-admin', `/v1/transactions/${ALPHA()}/reports`, {
      ...CONTENT,
      supersedesReportId: original.id,
      amendmentReason: 'A second attempt.',
    });
    expect([again.status, again.body.code]).toEqual([409, 'report_already_amended']);

    // Until the amendment is published, the investor still reads the original as current.
    expect(report((await call('investor-a', `/v1/reports/${original.id}`)).body).status).toBe('published');
    await post('prudent-admin', `/v1/reports/${amendment.id}/submit`);
    expect(
      (await post('prudent-verifier', `/v1/reports/${amendment.id}/publish`, { issuesFound: true })).status,
    ).toBe(200);

    const old = report((await call('investor-a', `/v1/reports/${original.id}`)).body);
    expect(old).toMatchObject({
      status: 'superseded',
      supersededByReportId: amendment.id,
      verifiedVolume: '80.000',
    });
    expect(report((await call('investor-a', `/v1/reports/${amendment.id}`)).body)).toMatchObject({
      status: 'published',
      verifiedVolume: '85.000',
      amendmentReason: 'Recount after bays 5 and 6 were opened.',
    });
  });

  it('refuses to amend an unpublished report, and requires a reason', async () => {
    const d = await draft();
    const res = await post('prudent-admin', `/v1/transactions/${ALPHA()}/reports`, {
      ...CONTENT,
      supersedesReportId: d.id,
      amendmentReason: 'Too early.',
    });
    expect([res.status, res.body.code]).toEqual([409, 'report_not_amendable']);
    const p = await publishedReport();
    const noReason = await post('prudent-admin', `/v1/transactions/${ALPHA()}/reports`, {
      ...CONTENT,
      supersedesReportId: p.id,
    });
    expect(noReason.status).toBe(400);
  });
});
