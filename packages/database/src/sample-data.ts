import { createHash } from 'node:crypto';
import type { DatabaseClient } from './client';

/**
 * The assessment's fictional sample book (section 5), loaded into one tenant. Used by `pnpm db:seed`
 * for local runs and by the integration and e2e suites, so the numbers the tests assert are the
 * numbers a reviewer sees. Idempotent: re-running it changes nothing.
 *
 * Capital deployed, investors, investees, commodities, principal repaid and Alpha's 100 t / 10%
 * threshold come from the assessment. Volumes for Horizon and Meridian, unit prices, dates and
 * agreement references are NOT in the assessment; they are fictional assumptions, chosen so that
 * volume x procurement price equals the capital deployed.
 *
 * Runs as the schema owner (it creates the tenant row), which bypasses RLS; the repayment guard is
 * a trigger, so it still applies here.
 */

const NAIRA = 100n; // kobo per naira
export const naira = (n: number | bigint): bigint => BigInt(n) * NAIRA;

export const SAMPLE_ORGANIZATIONS = [
  { key: 'prudent', kind: 'PRUDENT', name: 'Prudent Monitoring' },
  { key: 'investor-a', kind: 'INVESTOR', name: 'Investor A' },
  { key: 'investor-b', kind: 'INVESTOR', name: 'Investor B' },
  { key: 'alpha', kind: 'INVESTEE', name: 'Alpha Commodities' },
  { key: 'horizon', kind: 'INVESTEE', name: 'Horizon Trading' },
  { key: 'meridian', kind: 'INVESTEE', name: 'Meridian Minerals' },
] as const;
type OrgKey = (typeof SAMPLE_ORGANIZATIONS)[number]['key'];

/**
 * One account per person and per investor: Investor A and Investor B never share a login. `key`
 * names the sample person in tests; `mailbox` is the local part of their sign-in email.
 */
export const SAMPLE_USERS = [
  {
    key: 'prudent-admin',
    mailbox: 'admin',
    name: 'Prudent Administrator',
    org: 'prudent',
    role: 'prudent_admin',
  },
  {
    key: 'prudent-analyst',
    mailbox: 'analyst',
    name: 'Prudent Analyst',
    org: 'prudent',
    role: 'prudent_analyst',
  },
  {
    key: 'prudent-verifier',
    mailbox: 'verifier',
    name: 'Prudent Verifier',
    org: 'prudent',
    role: 'prudent_verifier',
  },
  { key: 'investor-a', mailbox: 'investor.a', name: 'Investor A User', org: 'investor-a', role: 'investor' },
  { key: 'investor-b', mailbox: 'investor.b', name: 'Investor B User', org: 'investor-b', role: 'investor' },
  { key: 'alpha-user', mailbox: 'alpha', name: 'Alpha Commodities User', org: 'alpha', role: 'investee' },
  { key: 'horizon-user', mailbox: 'horizon', name: 'Horizon Trading User', org: 'horizon', role: 'investee' },
  {
    key: 'meridian-user',
    mailbox: 'meridian',
    name: 'Meridian Minerals User',
    org: 'meridian',
    role: 'investee',
  },
] as const satisfies readonly { key: string; mailbox: string; name: string; org: OrgKey; role: string }[];
export type SampleUserKey = (typeof SAMPLE_USERS)[number]['key'];

/**
 * Sign-in emails are unique across the whole database (an account belongs to one workspace), so each
 * seeded tenant gets its own mail domain unless the caller chooses one (the demo workspace does).
 */
export const sampleEmailDomain = (tenantId: string) =>
  `${tenantId.slice(0, 8)}-${tenantId.slice(-12)}.prudent.test`;
export function sampleUserEmail(
  tenantId: string,
  key: SampleUserKey,
  domain = sampleEmailDomain(tenantId),
): string {
  return `${SAMPLE_USERS.find((u) => u.key === key)!.mailbox}@${domain}`;
}

export const SAMPLE_TRANSACTIONS = [
  {
    reference: 'TX-ALPHA-SESAME',
    investee: 'alpha',
    investor: 'investor-a',
    commodity: 'Sesame',
    capital: naira(100_000_000),
    expectedVolume: '100.000',
    procurementPrice: naira(1_000_000),
    projectedSalePrice: naira(1_250_000),
    thresholdBps: 1000,
    start: '2026-10-01',
    maturity: '2027-03-31',
    agreement: 'IA-ALPHA-2026-001',
    repaid: [{ reference: 'RCPT-ALPHA-001', amount: naira(20_000_000), on: '2026-12-01' }],
  },
  {
    reference: 'TX-HORIZON-SOYBEANS',
    investee: 'horizon',
    investor: 'investor-a',
    commodity: 'Soybeans',
    capital: naira(50_000_000),
    expectedVolume: '100.000',
    procurementPrice: naira(500_000),
    projectedSalePrice: naira(620_000),
    thresholdBps: 1000,
    start: '2026-10-15',
    maturity: '2027-04-15',
    agreement: 'IA-HORIZON-2026-001',
    repaid: [],
  },
  {
    reference: 'TX-MERIDIAN-LITHIUM',
    investee: 'meridian',
    investor: 'investor-b',
    commodity: 'Lithium',
    capital: naira(60_000_000),
    expectedVolume: '20.000',
    procurementPrice: naira(3_000_000),
    projectedSalePrice: naira(3_600_000),
    thresholdBps: 1000,
    start: '2026-09-01',
    maturity: '2027-06-30',
    agreement: 'IA-MERIDIAN-2026-001',
    repaid: [{ reference: 'RCPT-MERIDIAN-001', amount: naira(10_000_000), on: '2026-11-20' }],
  },
] as const;

/** Stable id per (tenant, key), so the seed is idempotent and each tenant gets its own ids. */
export function sampleId(tenantId: string, key: string): string {
  const h = createHash('sha256').update(`${tenantId}:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const sampleOrgId = (tenantId: string, key: OrgKey) => sampleId(tenantId, `org:${key}`);
export const sampleUserId = (tenantId: string, key: string) => sampleId(tenantId, `user:${key}`);
/** The authentication account (auth_user.id), which our users.external_id points at. */
export const sampleAuthUserId = (tenantId: string, key: string) => sampleId(tenantId, `auth:${key}`);
export const sampleTransactionId = (tenantId: string, reference: string) =>
  sampleId(tenantId, `tx:${reference}`);

export type SampleAuthOptions = {
  /** Mail domain for the sign-in emails. Default: one derived from the tenant id. */
  emailDomain?: string;
  /**
   * An Argon2id hash (from @ark-prudent/auth hashPassword) given to every sample account. Without
   * it the accounts exist but cannot sign in. The caller hashes, so no password reaches this package.
   */
  passwordHash?: string;
};

export async function seedSampleData(
  owner: DatabaseClient,
  tenantId: string,
  tenantName: string,
  auth: SampleAuthOptions = {},
): Promise<void> {
  const domain = auth.emailDomain ?? sampleEmailDomain(tenantId);
  await owner.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO tenants (id, name) VALUES (${tenantId}::uuid, ${tenantName}) ON CONFLICT (id) DO NOTHING`;
    for (const o of SAMPLE_ORGANIZATIONS) {
      await tx.$executeRaw`
        INSERT INTO organizations (id, tenant_id, kind, name)
        VALUES (${sampleOrgId(tenantId, o.key)}::uuid, ${tenantId}::uuid, ${o.kind}, ${o.name})
        ON CONFLICT (id) DO NOTHING`;
    }
    for (const u of SAMPLE_USERS) {
      const userId = sampleUserId(tenantId, u.key);
      const authUserId = sampleAuthUserId(tenantId, u.key);
      const email = sampleUserEmail(tenantId, u.key, domain);
      const kind = SAMPLE_ORGANIZATIONS.find((o) => o.key === u.org)!.kind;
      await tx.$executeRaw`
        INSERT INTO auth_user (id, tenant_id, name, email, email_verified)
        VALUES (${authUserId}::uuid, ${tenantId}::uuid, ${u.name}, ${email}, true)
        ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name`;
      if (auth.passwordHash) {
        await tx.$executeRaw`
          INSERT INTO auth_account (id, user_id, account_id, provider_id, password)
          VALUES (${sampleId(tenantId, `auth-account:${u.key}`)}::uuid, ${authUserId}::uuid, ${authUserId}, 'credential',
                  ${auth.passwordHash})
          ON CONFLICT (id) DO UPDATE SET password = EXCLUDED.password, updated_at = now()`;
      }
      await tx.$executeRaw`
        INSERT INTO users (id, tenant_id, external_id, display_name, email)
        VALUES (${userId}::uuid, ${tenantId}::uuid, ${authUserId}, ${u.name}, ${email})
        ON CONFLICT (id) DO UPDATE SET external_id = EXCLUDED.external_id, email = EXCLUDED.email`;
      await tx.$executeRaw`
        INSERT INTO organization_memberships (id, tenant_id, user_id, organization_id, organization_kind, role, effective_from)
        VALUES (${sampleId(tenantId, `membership:${u.key}`)}::uuid, ${tenantId}::uuid, ${userId}::uuid,
                ${sampleOrgId(tenantId, u.org)}::uuid, ${kind}, ${u.role}, '2026-01-01T00:00:00Z')
        ON CONFLICT (id) DO NOTHING`;
    }
    const admin = sampleUserId(tenantId, 'prudent-admin');
    for (const t of SAMPLE_TRANSACTIONS) {
      const txId = sampleTransactionId(tenantId, t.reference);
      const investee = sampleOrgId(tenantId, t.investee);
      const investor = sampleOrgId(tenantId, t.investor);
      await tx.$executeRaw`
        INSERT INTO transactions (id, tenant_id, reference, investee_org_id, investor_org_id, commodity,
          capital_deployed_kobo, expected_volume, procurement_price_kobo, projected_sale_price_kobo,
          start_date, maturity_date, deviation_threshold_bps, created_by_user_id)
        VALUES (${txId}::uuid, ${tenantId}::uuid, ${t.reference}, ${investee}::uuid, ${investor}::uuid, ${t.commodity},
          ${t.capital}, ${t.expectedVolume}::numeric, ${t.procurementPrice}, ${t.projectedSalePrice},
          ${t.start}::date, ${t.maturity}::date, ${t.thresholdBps}, ${admin}::uuid)
        ON CONFLICT (id) DO NOTHING`;
      await tx.$executeRaw`
        INSERT INTO transaction_access_grants (id, tenant_id, transaction_id, investor_org_id, investee_org_id,
          agreement_reference, effective_from, created_by_user_id)
        VALUES (${sampleId(tenantId, `grant:${t.reference}`)}::uuid, ${tenantId}::uuid, ${txId}::uuid,
          ${investor}::uuid, ${investee}::uuid, ${t.agreement}, ${t.start}::timestamptz, ${admin}::uuid)
        ON CONFLICT (id) DO NOTHING`;
      for (const r of t.repaid) {
        await tx.$executeRaw`
          INSERT INTO principal_repayments (id, tenant_id, transaction_id, amount_kobo, received_on, reference, recorded_by_user_id)
          SELECT ${sampleId(tenantId, `repayment:${r.reference}`)}::uuid, ${tenantId}::uuid, ${txId}::uuid,
            ${r.amount}, ${r.on}::date, ${r.reference}, ${admin}::uuid
           WHERE NOT EXISTS (SELECT 1 FROM principal_repayments
                              WHERE id = ${sampleId(tenantId, `repayment:${r.reference}`)}::uuid)`;
        // NOT EXISTS rather than ON CONFLICT: the over-repayment trigger fires BEFORE conflict
        // detection, so a re-seed after the API repaid more would abort instead of skipping.
      }
    }
  });
}
