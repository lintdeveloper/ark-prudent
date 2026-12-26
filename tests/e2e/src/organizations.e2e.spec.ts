import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MeSchema,
  OrganizationProfileSchema,
  PortfolioExposureSchema,
  SessionSchema,
  TransactionAmendmentSchema,
  TransactionSchema,
} from '@ark-prudent/contracts';
import {
  type SampleUserKey,
  createDatabaseClient,
  naira,
  sampleOrgId,
  seedSampleData,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { apiClient, runPasswordHash } from './session';

/**
 * A11 — Prudent creates and manages investee profiles and transaction records (assessment §3A;
 * ADR-031), as ONE history through the built API:
 *
 * Prudent records a new investee (Kano Grains, CAC RC 1234567) and a new investor; a look-alike
 * name is held for confirmation and the same registration refused. Prudent invites Kano's first
 * user, who signs in. A transaction is opened between Kano and Investor A. Prudent corrects the
 * procurement price, then records an agreed amendment that extends maturity and raises capital —
 * Investor A's exposure moves with it, and both parties read the same history. A repayment then
 * fixes the commodity; maturity cannot be pulled before it. Kano's member keeps its own contact
 * details current and touches nothing else. Prudent verifies Kano and correcting the registration
 * clears that. Suspending Kano locks its user out and stops new transactions; reactivating restores
 * both. Kano cannot be archived while principal is outstanding; the unused investor can, for good.
 */
const PORT = 3203;
const API = `http://127.0.0.1:${PORT}`;
const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const T = randomUUID();
let api: Started;
const client = apiClient(API);

const send = (key: SampleUserKey, method: string, path: string, body?: unknown) =>
  client.as(T, key, path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const get = (key: SampleUserKey, path: string) => client.as(T, key, path);
const post = (key: SampleUserKey, path: string, body?: unknown) => send(key, 'POST', path, body);
const patch = (key: SampleUserKey, path: string, body?: unknown) => send(key, 'PATCH', path, body);
const KANO_EMAIL = `kano.${randomUUID().slice(0, 8)}@e2e.test`;
const KANO_PASSWORD = `pw-${randomUUID()}`;
const asKano = (method: string, path: string, body?: unknown) =>
  client.asEmail(
    KANO_EMAIL,
    path,
    { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
    KANO_PASSWORD,
  );
const auditOf = async (key: string, id: string) =>
  (
    await owner.$queryRaw<{ event_type: string }[]>`
      SELECT event_type FROM audit_events WHERE tenant_id = ${T}::uuid AND payload->>${key} = ${id} ORDER BY seq`
  ).map((r) => r.event_type);

const KANO = {
  type: 'investee',
  name: 'Kano Grains Ltd',
  registrationType: 'RC',
  registrationNumber: 'RC 1234567',
  address: '14 Bompai Road, Kano',
  contact: { name: 'Aisha Bello', email: 'Ops@KanoGrains.example', phone: '+234 803 000 0001' },
  commodities: ['Sesame', 'Soybeans'],
};
let kanoId: string;
let financierId: string;
let txId: string;
const capitalOfInvestorA = async () => {
  const res = await get('investor-a', '/v1/portfolio/exposure');
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return BigInt(PortfolioExposureSchema.parse(res.body).totals.capitalDeployed);
};

beforeAll(async () => {
  await seedSampleData(owner, T, `e2e-orgs-${T.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    LOG_LEVEL: 'warn',
    PORT: String(PORT),
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-orgs-secret-0123456789abcdefghijklmnopqrstu',
    PORTAL_URL_ADMIN: 'https://admin.e2e.test',
    PORTAL_URL_INVESTOR: 'https://investor.e2e.test',
    PORTAL_URL_INVESTEE: 'https://investee.e2e.test',
    AUTH_RATE_LIMIT_PER_IP: '10000',
  });
  await waitFor(httpOk(`${API}/health/live`), 'API');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0);
  await owner.$disconnect();
});

describe('A11: Prudent creates and manages investees, investors and transaction records', () => {
  it('only Prudent operators create organizations', async () => {
    for (const key of ['investor-a', 'alpha-user', 'prudent-verifier'] as const)
      expect((await post(key, '/v1/organizations', KANO)).status, key).toBe(403);
  });

  it('records an investee by its CAC registration, with its contact and commodities', async () => {
    const missing = await post('prudent-analyst', '/v1/organizations', {
      ...KANO,
      registrationType: undefined,
      registrationNumber: undefined,
    });
    expect(missing.status).toBe(400);
    expect(missing.body.fields?.map((f) => f.field)).toEqual(['registrationNumber']);

    const created = await post('prudent-analyst', '/v1/organizations', KANO);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const kano = OrganizationProfileSchema.parse(created.body);
    expect(kano).toMatchObject({
      type: 'investee',
      status: 'active',
      country: 'NG',
      registration: { type: 'RC', number: '1234567' },
      contact: { name: 'Aisha Bello', email: 'ops@kanograins.example' },
      commodities: ['Sesame', 'Soybeans'],
      verification: null,
    });
    kanoId = kano.id;
    const [row] = await owner.$queryRaw<{ created_by: string }[]>`
      SELECT u.display_name AS created_by FROM organizations o JOIN users u ON u.id = o.created_by_user_id
       WHERE o.id = ${kanoId}::uuid`;
    expect(row!.created_by).toBe('Prudent Analyst');
  });

  it('holds a look-alike name for confirmation, and refuses a registration already recorded', async () => {
    const lookalike = { ...KANO, name: 'KANO GRAINS LIMITED', registrationNumber: '7654321' };
    const held = await post('prudent-analyst', '/v1/organizations', lookalike);
    expect(held.status).toBe(409);
    expect(held.body.code).toBe('organization_possible_duplicate');
    expect((held.body.meta as { similar: { id: string }[] }).similar.map((s) => s.id)).toEqual([kanoId]);

    const sameRc = await post('prudent-analyst', '/v1/organizations', {
      ...lookalike,
      registrationNumber: '1234567',
      confirmDuplicate: true,
    });
    expect(sameRc.status).toBe(409);
    expect(sameRc.body.code).toBe('registration_taken');
    const [count] = await owner.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM organizations WHERE tenant_id = ${T}::uuid AND name ILIKE 'kano%'`;
    expect(Number(count!.n)).toBe(1);
  });

  it('records an investor, which needs no CAC registration and trades no commodity', async () => {
    const created = await post('prudent-analyst', '/v1/organizations', {
      type: 'investor',
      name: 'Harmattan Capital Partners',
      country: 'GB',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    financierId = OrganizationProfileSchema.parse(created.body).id;
    const corrected = await patch('prudent-analyst', `/v1/organizations/${financierId}`, {
      country: 'GH',
      reason: 'Registered in Accra, not London',
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    expect(corrected.body.country).toBe('GH');
  });

  it('refuses a registration number whose prefix names another type', async () => {
    const res = await post('prudent-analyst', '/v1/organizations', {
      ...KANO,
      name: 'Zaria Pulses Ltd',
      registrationNumber: 'BN 7777777',
    });
    expect(res.status).toBe(400);
    expect(res.body.fields?.map((f) => f.field)).toEqual(['registrationNumber']);
  });

  it("invites Kano's first user, who signs in as a member of Kano", async () => {
    const invited = await post('prudent-admin', '/v1/invitations', {
      email: KANO_EMAIL,
      displayName: 'Aisha Bello',
      organizationId: kanoId,
      role: 'investee',
    });
    expect(invited.status, JSON.stringify(invited.body)).toBe(201);
    const [mail] = await owner.$queryRaw<{ link: string }[]>`
      SELECT envelope->'payload'->>'link' AS link FROM outbox_events
       WHERE event_type = 'invitation.email_requested' AND envelope->'payload'->>'to' = ${KANO_EMAIL}`;
    const token = new URL(mail!.link).searchParams.get('token')!;
    const accepted = await client.send('/v1/invitations/accept', {
      method: 'POST',
      body: JSON.stringify({ token, password: KANO_PASSWORD }),
    });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    const me = await client.send('/v1/me', {}, SessionSchema.parse(accepted.body).token);
    expect(MeSchema.parse(me.body)).toMatchObject({ role: 'investee', organization: { id: kanoId } });
  });

  it('opens a transaction between Kano and Investor A', async () => {
    const opened = await post('prudent-analyst', '/v1/transactions', {
      reference: 'TX-KANO-SESAME',
      investeeOrganizationId: kanoId,
      investorOrganizationId: sampleOrgId(T, 'investor-a'),
      commodity: 'Sesame',
      capitalDeployed: naira(40_000_000).toString(),
      expectedVolume: '40',
      procurementPrice: naira(1_000_000).toString(),
      projectedSalePrice: naira(1_250_000).toString(),
      startDate: '2026-12-01',
      maturityDate: '2027-05-31',
      deviationThresholdBps: 1000,
      agreementReference: 'IA-KANO-1',
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    txId = TransactionSchema.parse(opened.body).id;
  });

  it('shows each party only the organizations it deals with', async () => {
    const kanoSees = (await asKano('GET', '/v1/organizations')).items.map((o) => o.id);
    expect(kanoSees.sort()).toEqual([kanoId, sampleOrgId(T, 'investor-a')].sort());
    expect((await get('investor-b', `/v1/organizations/${kanoId}`)).status).toBe(404);
    const investees = await get('prudent-analyst', '/v1/organizations?type=investee&status=active');
    expect(investees.items.map((o) => o.name)).toEqual(
      expect.arrayContaining(['Alpha Commodities', 'Kano Grains Ltd']),
    );
    expect(investees.items.every((o) => o.type === 'investee')).toBe(true);
  });

  it('corrects a data-entry error, then records an agreed amendment; exposure follows', async () => {
    const before = await capitalOfInvestorA();
    const path = `/v1/transactions/${txId}/amendments`;
    for (const key of ['alpha-user', 'investor-a', 'prudent-verifier'] as const)
      expect(
        (await post(key, path, { kind: 'correction', reason: 'x', changes: { unit: 'bag' } })).status,
        key,
      ).toBe(403);

    const corrected = await post('prudent-analyst', path, {
      kind: 'correction',
      reason: 'Price keyed per bag, not per tonne',
      changes: { procurementPrice: naira(1_100_000).toString() },
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(201);
    expect(TransactionAmendmentSchema.parse(corrected.body.amendment)).toMatchObject({
      sequence: 1,
      kind: 'correction',
      changes: { procurementPrice: { from: naira(1_000_000).toString(), to: naira(1_100_000).toString() } },
      madeBy: { name: 'Prudent Analyst' },
    });

    const amended = await post('prudent-admin', path, {
      kind: 'amendment',
      amendmentReference: 'AMD-KANO-01',
      effectiveDate: '2026-12-20',
      changes: { maturityDate: '2027-08-31', capitalDeployed: naira(45_000_000).toString() },
    });
    expect(amended.status, JSON.stringify(amended.body)).toBe(201);
    expect(TransactionSchema.parse(amended.body.transaction)).toMatchObject({
      maturityDate: '2027-08-31',
      capitalDeployed: naira(45_000_000).toString(),
      procurementPrice: naira(1_100_000).toString(),
    });
    expect((await capitalOfInvestorA()) - before).toBe(naira(5_000_000));

    const nothing = await post('prudent-analyst', path, {
      kind: 'correction',
      reason: 'r',
      changes: { unit: 'tonne' },
    });
    expect(nothing.status).toBe(400);
    const transfer = await post('prudent-analyst', path, {
      kind: 'correction',
      reason: 'r',
      changes: { investorOrganizationId: sampleOrgId(T, 'investor-b') },
    });
    expect([transfer.status, transfer.body.code]).toEqual([422, 'transaction_transfer_not_supported']);

    for (const reader of [
      () => get('investor-a', path),
      () => asKano('GET', path),
      () => get('prudent-verifier', path),
    ]) {
      const history = await reader();
      expect(history.status).toBe(200);
      expect(history.items.map((a) => [a.sequence, a.kind])).toEqual([
        [1, 'correction'],
        [2, 'amendment'],
      ]);
    }
    expect((await get('investor-b', path)).status).toBe(404);
    expect(await auditOf('transactionId', txId)).toEqual([
      'transaction.created',
      'transaction.amended',
      'transaction.amended',
    ]);
  });

  it('fixes the commodity once a repayment exists, and keeps maturity after it', async () => {
    const paid = await post('prudent-analyst', `/v1/transactions/${txId}/repayments`, {
      reference: 'RCPT-KANO-1',
      amount: naira(5_000_000).toString(),
      receivedOn: '2026-12-22',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);
    const path = `/v1/transactions/${txId}/amendments`;
    const locked = await post('prudent-analyst', path, {
      kind: 'correction',
      reason: 'r',
      changes: { commodity: 'Soybeans' },
    });
    expect([locked.status, locked.body.code]).toEqual([409, 'transaction_term_locked']);
    const early = await post('prudent-analyst', path, {
      kind: 'amendment',
      amendmentReference: 'AMD-KANO-02',
      effectiveDate: '2026-12-22',
      changes: { maturityDate: '2026-12-21' },
    });
    expect(early.status).toBe(400);
    expect(early.body.fields?.[0]?.message).toMatch(/received on 2026-12-22/);
    const [n] = await owner.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM transaction_amendments WHERE transaction_id = ${txId}::uuid`;
    expect(Number(n!.n)).toBe(2);
  });

  it("lets Kano's member keep its own contact details current, and change nothing else", async () => {
    const own = await asKano('PATCH', `/v1/organizations/${kanoId.toUpperCase()}/contact`, {
      phone: '+234 803 000 0002',
    });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(OrganizationProfileSchema.parse(own.body).contact).toEqual({
      name: 'Aisha Bello',
      email: 'ops@kanograins.example',
      phone: '+234 803 000 0002',
    });
    expect(
      (await asKano('PATCH', `/v1/organizations/${kanoId}/contact`, { name: 'x', status: 'archived' }))
        .status,
    ).toBe(400);
    expect(
      (await asKano('PATCH', `/v1/organizations/${kanoId}`, { reason: 'r', name: 'Kano Grains Plc' })).status,
    ).toBe(403);
    const counterparty = await asKano('PATCH', `/v1/organizations/${sampleOrgId(T, 'investor-a')}/contact`, {
      name: 'x',
    });
    expect(counterparty.status).toBe(403);
    expect(
      (await asKano('PATCH', `/v1/organizations/${sampleOrgId(T, 'alpha')}/contact`, { name: 'x' })).status,
    ).toBe(404);
  });

  it('verifies Kano, and a corrected registration clears the verification', async () => {
    const verified = await post('prudent-analyst', `/v1/organizations/${kanoId}/verify`, {
      reference: 'CAC-SEARCH-2026-12-26',
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(OrganizationProfileSchema.parse(verified.body).verification).toMatchObject({
      reference: 'CAC-SEARCH-2026-12-26',
      by: { name: 'Prudent Analyst' },
    });
    const noReason = await patch('prudent-analyst', `/v1/organizations/${kanoId}`, {
      registrationNumber: '1234568',
    });
    expect(noReason.status).toBe(400);
    const corrected = await patch('prudent-analyst', `/v1/organizations/${kanoId}`, {
      registrationNumber: '1234568',
      reason: 'Last digit mistyped at onboarding',
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    expect(OrganizationProfileSchema.parse(corrected.body)).toMatchObject({
      registration: { type: 'RC', number: '1234568' },
      verification: null,
    });
    const [updated] = await owner.$queryRaw<{ payload: Record<string, unknown> }[]>`
      SELECT payload FROM audit_events WHERE tenant_id = ${T}::uuid AND event_type = 'organization.updated'
         AND payload->>'organizationId' = ${kanoId}`;
    expect(updated!.payload).toMatchObject({
      changes: { registrationNumber: { from: '1234567', to: '1234568' } },
      reason: 'Last digit mistyped at onboarding',
      verificationCleared: true,
    });
  });

  it('suspending Kano locks its user out and stops new transactions; reactivating restores both', async () => {
    expect(
      (await post('prudent-analyst', `/v1/organizations/${kanoId}/suspend`, { reason: 'r' })).status,
    ).toBe(403);
    const suspended = await post('prudent-admin', `/v1/organizations/${kanoId}/suspend`, {
      reason: 'KYC refresh overdue',
    });
    expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
    expect(suspended.body.status).toBe('suspended');
    const again = await post('prudent-admin', `/v1/organizations/${kanoId}/suspend`, { reason: 'r' });
    expect([again.status, again.body.code]).toEqual([409, 'organization_status_unchanged']);

    // Suspending the organization ends its members' sessions, and they cannot sign in again until
    // it is reactivated (ADR-036).
    const locked = await asKano('GET', '/v1/me');
    expect([locked.status, locked.body.code]).toEqual([401, 'unauthenticated']);
    client.forget(KANO_EMAIL);
    await expect(asKano('GET', '/v1/me')).rejects.toThrow(/401 .*invalid_credentials/);
    const refused = await post('prudent-analyst', '/v1/transactions', {
      reference: 'TX-KANO-SOY',
      investeeOrganizationId: kanoId,
      investorOrganizationId: sampleOrgId(T, 'investor-a'),
      commodity: 'Soybeans',
      capitalDeployed: '100000',
      expectedVolume: '1',
      procurementPrice: '1000',
      projectedSalePrice: '1200',
      startDate: '2026-12-26',
      maturityDate: '2027-01-31',
      deviationThresholdBps: 500,
      agreementReference: 'IA-KANO-2',
    });
    expect([refused.status, refused.body.code]).toEqual([422, 'invalid_party']);

    const back = await post('prudent-admin', `/v1/organizations/${kanoId}/reactivate`, {
      reason: 'KYC refreshed',
    });
    expect(back.status).toBe(200);
    expect((await asKano('GET', '/v1/me')).status).toBe(200);
  });

  it('archives only what nothing is owed on, and an archived organization never changes', async () => {
    const owed = await post('prudent-admin', `/v1/organizations/${kanoId}/archive`, { reason: 'Wound up' });
    expect([owed.status, owed.body.code]).toEqual([409, 'organization_has_outstanding_principal']);

    const archived = await post('prudent-admin', `/v1/organizations/${financierId}/archive`, {
      reason: 'Never funded',
    });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(archived.body.status).toBe('archived');
    for (const attempt of [
      () => patch('prudent-analyst', `/v1/organizations/${financierId}`, { reason: 'r', address: 'x' }),
      () => post('prudent-admin', `/v1/organizations/${financierId}/reactivate`, { reason: 'r' }),
      () => post('prudent-analyst', `/v1/organizations/${financierId}/verify`, { reference: 'x' }),
    ]) {
      const res = await attempt();
      expect([res.status, res.body.code]).toEqual([409, 'organization_archived']);
    }
    expect(
      (await get('prudent-analyst', '/v1/organizations?status=archived')).items.map((o) => o.id),
    ).toEqual([financierId]);
  });

  it('keeps the whole history of Kano in the audit trail', async () => {
    expect(await auditOf('organizationId', kanoId)).toEqual([
      'organization.created',
      'invitation.created',
      'organization.contact_updated',
      'organization.verified',
      'organization.updated',
      'organization.suspended',
      'organization.reactivated',
    ]);
  });
});
