import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  organizationScope,
  sampleOrgId,
  sampleTransactionId,
  sampleUserId,
  seedSampleData,
  tenantScope,
  withOrganizationTx,
} from '@ark-prudent/database';
import { app, newTenant, owner } from './clients';

/**
 * Monitoring reports (ADR-026), exercised as the REAL runtime role (prudent_app) with no WHERE
 * clauses, so these prove what the database alone enforces: who sees drafts, four eyes, the
 * lifecycle, immutability once published, and append-only evidence and returns.
 */
const ownerDb = owner();
const appDb = app(4);
let t1: string;
let t2: string;

beforeAll(async () => {
  t1 = await newTenant(ownerDb, 'reports-1');
  t2 = await newTenant(ownerDb, 'reports-2');
  await seedSampleData(ownerDb, t1, 'unused');
  await seedSampleData(ownerDb, t2, 'unused');
});
afterAll(async () => {
  await Promise.all([ownerDb.$disconnect(), appDb.$disconnect()]);
});

type OrgKey = Parameters<typeof sampleOrgId>[1];
const as = <T>(tenant: string, org: OrgKey, fn: Parameters<typeof withOrganizationTx<T>>[2]) =>
  withOrganizationTx(appDb, organizationScope(tenantScope(tenant), sampleOrgId(tenant, org)), fn);

let sequence = 0;
/** A draft by the analyst on Alpha's transaction, inserted as Prudent. Returns its id. */
async function draft(
  tenant: string,
  opts: { transaction?: string; supersedes?: { id: string; reference: string; revision: number } } = {},
): Promise<{ id: string; reference: string }> {
  const id = randomUUID();
  const reference = opts.supersedes?.reference ?? `PMR-2026-${String(++sequence).padStart(4, '0')}`;
  const analyst = sampleUserId(tenant, 'prudent-analyst');
  const transactionId = opts.transaction ?? sampleTransactionId(tenant, 'TX-ALPHA-SESAME');
  await as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`
      INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, revision, supersedes_report_id,
        amendment_reason, period_start, period_end, visit_dates, site_location, summary, contributor_user_ids,
        created_by_user_id)
      VALUES (${id}::uuid, ${tenant}::uuid, ${transactionId}::uuid, ${reference},
        ${opts.supersedes ? opts.supersedes.revision + 1 : 1}, ${opts.supersedes?.id ?? null}::uuid,
        ${opts.supersedes ? 'Recount.' : null}, '2026-12-01', '2026-12-20', ARRAY['2026-12-10']::date[],
        'Dawanau, Kano', 'Procurement behind plan.', ARRAY[${analyst}]::uuid[], ${analyst}::uuid)`,
  );
  return { id, reference };
}

const submit = (tenant: string, id: string) =>
  as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`UPDATE monitoring_reports SET status = 'submitted', submitted_at = now(),
      submitted_by_user_id = ${sampleUserId(tenant, 'prudent-analyst')}::uuid WHERE id = ${id}::uuid`,
  );
const publish = (tenant: string, id: string, by: Parameters<typeof sampleUserId>[1] = 'prudent-verifier') =>
  as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`UPDATE monitoring_reports SET status = 'published', published_at = now(), issues_found = true,
      published_by_user_id = ${sampleUserId(tenant, by)}::uuid WHERE id = ${id}::uuid`,
  );
async function published(tenant: string) {
  const r = await draft(tenant);
  await submit(tenant, r.id);
  await publish(tenant, r.id);
  return r;
}
const visibleTo = (tenant: string, org: OrgKey, id: string) =>
  as(
    tenant,
    org,
    (tx) => tx.$queryRaw<{ status: string }[]>`SELECT status FROM monitoring_reports WHERE id = ${id}::uuid`,
  ).then((rows) => rows.map((r) => r.status));
const addEvidence = (tenant: string, reportId: string) =>
  as(
    tenant,
    'prudent',
    (tx) =>
      tx.$executeRaw`
      INSERT INTO monitoring_evidence (id, tenant_id, report_id, kind, file_name, content_type, size_bytes, sha256,
        uploaded_by_user_id)
      VALUES (${randomUUID()}::uuid, ${tenant}::uuid, ${reportId}::uuid, 'photo', 'bay.jpg', 'image/jpeg', 10,
        ${'a'.repeat(64)}, ${sampleUserId(tenant, 'prudent-analyst')}::uuid)`,
  );

describe('who can read a report (row-level security)', () => {
  it('hides drafts and submitted reports from everyone but Prudent', async () => {
    const r = await draft(t1);
    expect(await visibleTo(t1, 'prudent', r.id)).toEqual(['draft']);
    expect(await visibleTo(t1, 'investor-a', r.id)).toEqual([]);
    expect(await visibleTo(t1, 'alpha', r.id)).toEqual([]);
    await submit(t1, r.id);
    expect(await visibleTo(t1, 'investor-a', r.id)).toEqual([]);
  });

  it('shows a published report to the transaction investor and investee, and to no one else', async () => {
    const r = await published(t1);
    expect(await visibleTo(t1, 'investor-a', r.id)).toEqual(['published']);
    expect(await visibleTo(t1, 'alpha', r.id)).toEqual(['published']);
    expect(await visibleTo(t1, 'investor-b', r.id)).toEqual([]);
    expect(await visibleTo(t1, 'meridian', r.id)).toEqual([]);
    expect(await visibleTo(t2, 'prudent', r.id)).toEqual([]);
  });

  it('never shows return remarks to anyone but Prudent', async () => {
    const r = await draft(t1);
    await submit(t1, r.id);
    await as(
      t1,
      'prudent',
      (tx) =>
        tx.$executeRaw`UPDATE monitoring_reports SET status = 'draft', submitted_at = NULL, submitted_by_user_id = NULL
        WHERE id = ${r.id}::uuid`,
    );
    await as(
      t1,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO monitoring_report_returns (id, tenant_id, report_id, remarks, returned_by_user_id)
        VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${r.id}::uuid, 'Add the receipt.',
                ${sampleUserId(t1, 'prudent-verifier')}::uuid)`,
    );
    await submit(t1, r.id);
    await publish(t1, r.id);
    const returns = (org: OrgKey) =>
      as(
        t1,
        org,
        (tx) =>
          tx.$queryRaw<unknown[]>`SELECT 1 FROM monitoring_report_returns WHERE report_id = ${r.id}::uuid`,
      );
    expect(await returns('prudent')).toHaveLength(1);
    expect(await returns('investor-a')).toHaveLength(0);
    expect(await returns('alpha')).toHaveLength(0);
  });

  it('refuses a report written by anyone but Prudent, or on another tenant transaction', async () => {
    const id = randomUUID();
    await expect(
      as(
        t1,
        'investor-a',
        (tx) =>
          tx.$executeRaw`INSERT INTO monitoring_reports (id, tenant_id, transaction_id, reference, period_start,
          period_end, visit_dates, site_location, summary, contributor_user_ids, created_by_user_id)
          VALUES (${id}::uuid, ${t1}::uuid, ${sampleTransactionId(t1, 'TX-ALPHA-SESAME')}::uuid, 'PMR-2026-9999',
          '2026-12-01', '2026-12-02', ARRAY['2026-12-01']::date[], 'x', 'x',
          ARRAY[${sampleUserId(t1, 'investor-a')}]::uuid[], ${sampleUserId(t1, 'investor-a')}::uuid)`,
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(draft(t1, { transaction: sampleTransactionId(t2, 'TX-ALPHA-SESAME') })).rejects.toThrow(
      /not in this tenant/,
    );
  });
});

describe('the lifecycle the database enforces', () => {
  it('refuses publication by anyone who contributed (four eyes)', async () => {
    const r = await draft(t1);
    await submit(t1, r.id);
    await expect(publish(t1, r.id, 'prudent-analyst')).rejects.toThrow(/monitoring_reports_four_eyes/);
    await publish(t1, r.id, 'prudent-verifier');
  });

  it('refuses a skipped step: a draft cannot be published, nor a published report returned', async () => {
    const r = await draft(t1);
    await expect(publish(t1, r.id)).rejects.toThrow(/cannot go from draft to published/);
    await submit(t1, r.id);
    await publish(t1, r.id);
    await expect(
      as(
        t1,
        'prudent',
        (tx) => tx.$executeRaw`UPDATE monitoring_reports SET status = 'draft' WHERE id = ${r.id}::uuid`,
      ),
    ).rejects.toThrow(/cannot go from published to draft/);
  });

  it('never changes a published report: content, attestation, identity', async () => {
    const r = await published(t1);
    const change = (set: string) =>
      as(t1, 'prudent', (tx) =>
        tx.$executeRawUnsafe(`UPDATE monitoring_reports SET ${set} WHERE id = $1::uuid`, r.id),
      );
    // Any change that is not superseding it is a refused transition.
    await expect(change(`summary = 'rewritten'`)).rejects.toThrow(/cannot go from published to published/);
    // Superseding is the one way out, and it cannot carry a change with it.
    const supersede = `status = 'superseded', superseded_at = now()`;
    await expect(change(`${supersede}, summary = 'rewritten'`)).rejects.toThrow(
      /published monitoring report cannot be edited/,
    );
    await expect(change(`${supersede}, issues_found = false`)).rejects.toThrow(/attestation never changes/);
    await expect(change(`reference = 'PMR-2026-9998'`)).rejects.toThrow(
      /identity and provenance never change/,
    );
  });

  it('accepts evidence on a draft only', async () => {
    const r = await draft(t1);
    await addEvidence(t1, r.id);
    await submit(t1, r.id);
    await expect(addEvidence(t1, r.id)).rejects.toThrow(/only to a draft/);
  });

  it('deletes and truncates nothing, even as the table owner', async () => {
    // The owner bypasses grants and row-level security, so only the append-only triggers can refuse.
    // A fresh draft with no children, so no foreign key can refuse in their place.
    const bare = await draft(t1);
    await expect(
      ownerDb.$executeRawUnsafe(`DELETE FROM monitoring_reports WHERE id = $1::uuid`, bare.id),
    ).rejects.toThrow(/monitoring_reports is append-only: DELETE refused/);
    const r = await draft(t1);
    await addEvidence(t1, r.id);
    await submit(t1, r.id);
    await as(
      t1,
      'prudent',
      (tx) =>
        tx.$executeRaw`UPDATE monitoring_reports SET status = 'draft', submitted_at = NULL, submitted_by_user_id = NULL
        WHERE id = ${r.id}::uuid`,
    );
    await as(
      t1,
      'prudent',
      (tx) =>
        tx.$executeRaw`INSERT INTO monitoring_report_returns (id, tenant_id, report_id, remarks, returned_by_user_id)
        VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${r.id}::uuid, 'Recount.', ${sampleUserId(t1, 'prudent-verifier')}::uuid)`,
    );
    for (const table of ['monitoring_evidence', 'monitoring_report_returns']) {
      await expect(
        ownerDb.$executeRawUnsafe(`DELETE FROM ${table} WHERE report_id = $1::uuid`, r.id),
      ).rejects.toThrow(new RegExp(`${table} is append-only: DELETE refused`));
      await expect(ownerDb.$executeRawUnsafe(`TRUNCATE ${table}`)).rejects.toThrow(
        new RegExp(`${table} is append-only: TRUNCATE refused`),
      );
    }
    const still = await ownerDb.$queryRaw<{ n: number }[]>`
      SELECT ((SELECT count(*) FROM monitoring_evidence WHERE report_id = ${r.id}::uuid)
            + (SELECT count(*) FROM monitoring_report_returns WHERE report_id = ${r.id}::uuid))::int AS n`;
    expect(still[0]!.n).toBe(2);
  });

  it('keeps the contributor list complete, so four eyes holds for submitters and uploaders too', async () => {
    // Submitted "by the verifier" without recording them as a contributor: refused.
    const r = await draft(t1);
    await expect(
      as(
        t1,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE monitoring_reports SET status = 'submitted', submitted_at = now(),
          submitted_by_user_id = ${sampleUserId(t1, 'prudent-verifier')}::uuid WHERE id = ${r.id}::uuid`,
      ),
    ).rejects.toThrow(/monitoring_reports_submitter_contributed/);
    // Evidence uploaded by someone not recorded as a contributor: refused.
    await expect(
      as(
        t1,
        'prudent',
        (tx) =>
          tx.$executeRaw`
          INSERT INTO monitoring_evidence (id, tenant_id, report_id, kind, file_name, content_type, size_bytes,
            sha256, uploaded_by_user_id)
          VALUES (${randomUUID()}::uuid, ${t1}::uuid, ${r.id}::uuid, 'photo', 'x.jpg', 'image/jpeg', 1,
            ${'b'.repeat(64)}, ${sampleUserId(t1, 'prudent-verifier')}::uuid)`,
      ),
    ).rejects.toThrow(/must be recorded as a contributor/);
  });

  it('supersedes a report only when a published amendment names it', async () => {
    const original = await published(t1);
    const supersede = () =>
      as(
        t1,
        'prudent',
        (tx) =>
          tx.$executeRaw`UPDATE monitoring_reports SET status = 'superseded', superseded_at = now()
          WHERE id = ${original.id}::uuid`,
      );
    await expect(supersede()).rejects.toThrow(/only by a published amendment/);
    const amendment = await draft(t1, { supersedes: { ...original, revision: 1 } });
    await expect(supersede()).rejects.toThrow(/only by a published amendment/); // a draft is not enough
    await submit(t1, amendment.id);
    await publish(t1, amendment.id);
    await supersede();
  });
});

describe('amendments', () => {
  it('chains a new revision to a published report, once', async () => {
    const original = await published(t1);
    const amendment = await draft(t1, { supersedes: { ...original, revision: 1 } });
    await expect(draft(t1, { supersedes: { ...original, revision: 1 } })).rejects.toThrow(
      /unique|duplicate/i,
    );
    await submit(t1, amendment.id);
    await publish(t1, amendment.id);
    await as(
      t1,
      'prudent',
      (tx) =>
        tx.$executeRaw`UPDATE monitoring_reports SET status = 'superseded', superseded_at = now() WHERE id = ${original.id}::uuid`,
    );
    expect(await visibleTo(t1, 'investor-a', original.id)).toEqual(['superseded']);
  });

  it('refuses to amend a report that is not published, or to skip a revision number', async () => {
    const unpublished = await draft(t1);
    await expect(draft(t1, { supersedes: { ...unpublished, revision: 1 } })).rejects.toThrow(
      /only a published report can be amended/,
    );
    const original = await published(t1);
    await expect(draft(t1, { supersedes: { ...original, revision: 2 } })).rejects.toThrow(/next revision/);
  });
});
