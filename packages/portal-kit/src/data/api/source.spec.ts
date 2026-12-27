import { PrudentApiError } from '@ark-prudent/api-client';
import { describe, expect, it, vi } from 'vitest';
import type { Viewer } from '../types.js';
import { apiData, milestoneRefusal, organizationRefusal, refusal, transactionRefusal } from './source.js';
import { alert, entry, report, transaction, TX, TX2 } from './fixtures.spec-data.js';

const page = <T>(items: T[]) => Promise.resolve({ items, perPage: 100, nextCursor: null });
const apiError = (status: number, code?: string) =>
  new PrudentApiError(status, code ? ({ code, message: code } as never) : undefined, 'corr-1');

const prudent: Viewer = {
  userId: 'u1',
  name: 'Ada',
  organizationId: 'org-p',
  type: 'prudent',
  role: 'prudent_analyst',
};
const investee: Viewer = {
  userId: 'u2',
  name: 'Ola',
  organizationId: 'org-i',
  type: 'investee',
  role: 'investee',
};

/** Only the calls a test makes need to exist: anything else throws, so a stray call is loud. */
function fakeApi(over: Record<string, unknown>) {
  const missing = (path: string): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => (key === 'then' ? undefined : missing(`${path}.${String(key)}`)),
      apply: () => {
        throw new Error(`unexpected API call: ${path}`);
      },
    });
  const merge = (base: Record<string, unknown>, path: string): unknown =>
    new Proxy(base, {
      get: (t, key) => {
        const v = t[key as string];
        if (v === undefined) return missing(`${path}.${String(key)}`);
        return typeof v === 'object' && v !== null && !Array.isArray(v)
          ? merge(v as Record<string, unknown>, `${path}.${String(key)}`)
          : v;
      },
    });
  return merge(over, 'api') as Parameters<typeof apiData>[0];
}

describe('refusal', () => {
  it('passes a catalogued API code through as the refusal', () =>
    expect(refusal(apiError(409, 'reference_taken'))).toEqual({ ok: false, error: 'reference_taken' }));
  it('throws a code the catalogue does not name, rather than inventing a state', () =>
    expect(() => refusal(apiError(409, 'not_a_real_code'))).toThrow(PrudentApiError));
  it('throws when the API was not reached at all', () =>
    expect(() => refusal(new Error('ECONNREFUSED'))).toThrow('ECONNREFUSED'));
});

describe('apiData reads', () => {
  it('counts open and acknowledged alerts per transaction, never cleared or resolved', async () => {
    const list = vi.fn(({ status }: { status: string }) =>
      page(
        status === 'open'
          ? [alert({ status: 'open' }), alert({ id: 'x2', status: 'open', transactionId: TX2 })]
          : [alert({ id: 'x3', status: 'acknowledged' })],
      ),
    );
    const data = apiData(
      fakeApi({
        transactions: { list: () => page([transaction(), transaction({ id: TX2, reference: 'TXN-2' })]) },
        alerts: { list },
      }),
      prudent,
    );
    const txs = await data.transactions();
    expect(txs.map((t) => [t.reference, t.unresolvedAlerts])).toEqual([
      ['TXN-2026-0001', 2],
      ['TXN-2', 1],
    ]);
    expect(list.mock.calls.map(([q]) => q.status)).toEqual(['open', 'acknowledged']);
  });

  it('reads the transaction list once per request, however many reports name it', async () => {
    const list = vi.fn(() => page([transaction()]));
    const data = apiData(
      fakeApi({
        transactions: { list },
        reports: { list: () => page([report(), report({ id: 'r2', reference: 'PMR-2' })]) },
      }),
      prudent,
    );
    const reports = await data.reports();
    expect(reports.map((r) => r.transaction.investee)).toEqual(['Alpha Commodities', 'Alpha Commodities']);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('links each revision to the other, both ways, from the reports already read', async () => {
    const older = report({
      id: 'r-old',
      reference: 'PMR-2026-0001',
      status: 'superseded',
      supersededByReportId: 'r-new',
    });
    const newer = report({
      id: 'r-new',
      reference: 'PMR-2026-0001',
      revision: 2,
      supersedesReportId: 'r-old',
    });
    const data = apiData(
      fakeApi({
        transactions: { list: () => page([transaction()]) },
        reports: { list: () => page([newer, older]) },
      }),
      prudent,
    );
    const [n, o] = await data.reports();
    expect(n!.supersedes).toEqual({ id: 'r-old', reference: 'PMR-2026-0001', revision: 1 });
    expect(n!.supersededBy).toBeNull();
    expect(o!.supersededBy).toEqual({ id: 'r-new', reference: 'PMR-2026-0001', revision: 2 });
  });

  it('is undefined for something the API will not show, and throws for anything else', async () => {
    const data = apiData(
      fakeApi({
        transactions: { list: () => page([]) },
        reports: {
          get: (id: string) =>
            Promise.reject(
              apiError(id === 'gone' ? 404 : 500, id === 'gone' ? 'not_found' : 'internal_error'),
            ),
        },
      }),
      prudent,
    );
    await expect(data.report('gone')).resolves.toBeUndefined();
    await expect(data.report('boom')).rejects.toThrow(PrudentApiError);
  });

  it('merges activity across transactions, latest first, up to the limit', async () => {
    const byTx: Record<string, ReturnType<typeof entry>[]> = {
      [TX]: [
        entry({ id: 'a1', at: '2026-12-01T09:00:00.000Z' }),
        entry({ id: 'a3', at: '2026-12-03T09:00:00.000Z' }),
      ],
      [TX2]: [entry({ id: 'a2', at: '2026-12-02T09:00:00.000Z' })],
    };
    const data = apiData(
      fakeApi({
        transactions: {
          list: () => page([transaction(), transaction({ id: TX2, reference: 'TXN-2' })]),
          activity: (id: string) => page(byTx[id]!),
        },
      }),
      prudent,
    );
    const feed = await data.activity({ limit: 2 });
    expect(feed.map((a) => [a.id, a.transaction])).toEqual([
      ['a3', 'TXN-2026-0001'],
      ['a2', 'TXN-2'],
    ]);
  });

  it('shows a party its own organisation only, without asking for the list', async () => {
    const get = vi.fn(() =>
      Promise.resolve({
        id: 'org-i',
        type: 'investee',
        name: 'Alpha',
        status: 'active',
        registration: null,
        address: null,
        contact: { name: null, email: null, phone: null },
        verification: null,
      }),
    );
    const data = apiData(fakeApi({ organizations: { get } }), investee);
    expect((await data.organizations()).map((o) => o.id)).toEqual(['org-i']);
    expect(get).toHaveBeenCalledWith('org-i');
  });

  it('shows nobody, not an error page, when the API keeps a membership list to administrators', async () => {
    const data = apiData(
      fakeApi({ organizations: { memberships: () => Promise.reject(apiError(403, 'forbidden')) } }),
      investee,
    );
    await expect(data.people('org-i')).resolves.toEqual([]);
  });
});

describe('apiData actions', () => {
  const damp = { category: 'storage' as const, severity: 'high' as const, note: 'Damp north wall.' };
  const short = {
    category: 'procurement' as const,
    severity: 'medium' as const,
    note: 'Short of the declared tonnage.',
    declaredQuantity: '100',
    verifiedQuantity: '82',
    unit: 't',
  };
  const view = (f: Record<string, unknown>) =>
    ({
      declaredQuantity: null,
      verifiedQuantity: null,
      unit: null,
      condition: null,
      ...f,
    }) as Parameters<ReturnType<typeof apiData>['addFinding']>[1];

  it('saves edited content naming the version the page was read at', async () => {
    const update = vi.fn(() => Promise.resolve(report({ status: 'draft' })));
    const data = apiData(fakeApi({ reports: { update } }), prudent);
    const input = {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      visitDates: ['2026-12-10'],
      siteLocation: 'Kano',
      summary: 'Counted.',
      verifiedVolume: null,
    };
    expect(await data.updateReport('r-1', input, '2026-12-26T10:00:00.000Z')).toEqual({
      ok: true,
      notice: 'report_updated',
    });
    expect(update).toHaveBeenCalledWith(
      'r-1',
      expect.objectContaining({ expectedUpdatedAt: '2026-12-26T10:00:00.000Z', summary: 'Counted.' }),
    );
  });

  it('removes the finding the page showed, and refuses when the list changed under it', async () => {
    const update = vi.fn(() => Promise.resolve(report({ status: 'draft' })));
    const data = apiData(
      fakeApi({
        reports: { get: () => Promise.resolve(report({ status: 'draft', findings: [damp, short] })), update },
      }),
      prudent,
    );
    // Someone removed the first finding meanwhile: index 0 is now a different one.
    expect(await data.removeFinding('r1', 0, view(short))).toEqual({ ok: false, error: 'stale_form' });
    expect(await data.removeFinding('r1', 5, view(damp))).toEqual({ ok: false, error: 'stale_form' });
    expect(update).not.toHaveBeenCalled();

    expect(await data.removeFinding('r1', 1, view(short))).toEqual({ ok: true, notice: 'finding_removed' });
    // Sent with the updatedAt it read, so the API refuses it if the report moved on in between.
    expect(update).toHaveBeenCalledWith('r1', { findings: [damp], expectedUpdatedAt: report().updatedAt });
  });

  it("passes on the API's report_changed when someone edited the report between the read and the write", async () => {
    const data = apiData(
      fakeApi({
        reports: {
          get: () => Promise.resolve(report({ status: 'draft', findings: [damp] })),
          update: () => Promise.reject(apiError(409, 'report_changed')),
        },
      }),
      prudent,
    );
    expect(await data.addFinding('r1', view(short))).toEqual({ ok: false, error: 'report_changed' });
  });

  it('appends a finding to those already there, leaving absent fields out', async () => {
    const update = vi.fn(() => Promise.resolve(report({ status: 'draft' })));
    const data = apiData(
      fakeApi({
        reports: { get: () => Promise.resolve(report({ status: 'draft', findings: [damp] })), update },
      }),
      prudent,
    );
    await data.addFinding('r1', view(short));
    expect(update).toHaveBeenCalledWith('r1', {
      findings: [damp, short],
      expectedUpdatedAt: report().updatedAt,
    });
  });

  it('starts a correction on the published report, carrying its findings and naming it', async () => {
    const draft = vi.fn(() => Promise.resolve(report({ id: 'r2', status: 'draft' })));
    const published = report({ id: 'r1', status: 'published', findings: [short] });
    const data = apiData(fakeApi({ reports: { get: () => Promise.resolve(published), draft } }), prudent);
    const input = {
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      visitDates: ['2026-11-20'],
      siteLocation: 'Gombe',
      summary: 'Recounted.',
      verifiedVolume: '84',
      amendmentReason: 'Weighbridge tickets.',
    };
    expect(await data.amendReport('r1', input)).toEqual({
      ok: true,
      notice: 'report_amendment_created',
      id: 'r2',
    });
    expect(draft).toHaveBeenCalledWith(TX, {
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      visitDates: ['2026-11-20'],
      siteLocation: 'Gombe',
      summary: 'Recounted.',
      verifiedVolume: '84',
      findings: [short],
      supersedesReportId: 'r1',
      amendmentReason: 'Weighbridge tickets.',
    });
  });

  it('drafts a report from the end of the last published one to the visit, with the volume as a decimal string', async () => {
    const draft = vi.fn(() => Promise.resolve(report({ id: 'new', status: 'draft' })));
    const data = apiData(
      fakeApi({
        transactions: { list: () => page([transaction()]) },
        reports: {
          list: () => page([report({ periodEnd: '2026-11-25' }), report({ periodEnd: '2026-12-10' })]),
          draft,
        },
      }),
      prudent,
    );
    const result = await data.createReport({
      transactionId: TX,
      visitDate: '2026-12-22',
      siteLocation: 'Kano warehouse',
      verifiedVolume: 92.5,
      summary: 'Counted.',
    });
    expect(result).toEqual({ ok: true, notice: 'report_created', id: 'new' });
    expect(draft).toHaveBeenCalledWith(TX, {
      periodStart: '2026-12-10',
      periodEnd: '2026-12-22',
      visitDates: ['2026-12-22'],
      siteLocation: 'Kano warehouse',
      summary: 'Counted.',
      verifiedVolume: '92.5',
      findings: [],
    });
  });

  it('starts the first report at the start of the transaction', async () => {
    const draft = vi.fn(() => Promise.resolve(report({ id: 'new', status: 'draft' })));
    const data = apiData(
      fakeApi({
        transactions: { list: () => page([transaction()]) },
        reports: { list: () => page([]), draft },
      }),
      prudent,
    );
    await data.createReport({
      transactionId: TX,
      visitDate: '2026-11-24',
      siteLocation: 'S',
      verifiedVolume: 1,
      summary: 'x',
    });
    expect(draft).toHaveBeenCalledWith(
      TX,
      expect.objectContaining({ periodStart: '2026-10-01', periodEnd: '2026-11-24' }),
    );
  });

  it('gives a visit dated before the last published period its own day, not the whole transaction', async () => {
    const draft = vi.fn(() => Promise.resolve(report({ id: 'new', status: 'draft' })));
    const data = apiData(
      fakeApi({
        transactions: { list: () => page([transaction()]) },
        reports: { list: () => page([report({ periodEnd: '2026-12-10' })]), draft },
      }),
      prudent,
    );
    await data.createReport({
      transactionId: TX,
      visitDate: '2026-12-05',
      siteLocation: 'S',
      verifiedVolume: 1,
      summary: 'x',
    });
    expect(draft).toHaveBeenCalledWith(
      TX,
      expect.objectContaining({ periodStart: '2026-12-05', periodEnd: '2026-12-05' }),
    );
  });

  it('does not draft at all when it cannot read the published reports, rather than guess the period', async () => {
    const draft = vi.fn();
    const data = apiData(
      fakeApi({
        transactions: { list: () => page([transaction()]) },
        reports: { list: () => Promise.reject(apiError(500, 'internal_error')), draft },
      }),
      prudent,
    );
    await expect(
      data.createReport({
        transactionId: TX,
        visitDate: '2026-12-22',
        siteLocation: 'S',
        verifiedVolume: 1,
        summary: 'x',
      }),
    ).rejects.toThrow(PrudentApiError);
    expect(draft).not.toHaveBeenCalled();
  });

  it("passes the API's refusal through with its own code", async () => {
    const data = apiData(
      fakeApi({ reports: { publish: () => Promise.reject(apiError(409, 'maker_checker_required')) } }),
      prudent,
    );
    await expect(data.publishReport('r1', false)).resolves.toEqual({
      ok: false,
      error: 'maker_checker_required',
    });
  });

  it('records a recommendation with the API field names, and a due date only when given', async () => {
    const record = vi.fn(() => Promise.resolve({}));
    const data = apiData(fakeApi({ recommendations: { record } }), prudent);
    await data.addRecommendation(TX, { title: 'T', detail: 'D', priority: 'low', responsible: 'prudent' });
    expect(record).toHaveBeenCalledWith(TX, {
      title: 'T',
      action: 'D',
      priority: 'low',
      responsibleParty: 'prudent',
    });
  });

  it('acknowledges without a note when none was written', async () => {
    const acknowledge = vi.fn(() => Promise.resolve({}));
    const data = apiData(fakeApi({ alerts: { acknowledge } }), prudent);
    await data.acknowledgeAlert('a1', '  ');
    expect(acknowledge).toHaveBeenCalledWith('a1', undefined);
  });

  it("updates the viewer's own organisation's email and phone, and nothing else", async () => {
    const updateContact = vi.fn(() => Promise.resolve({}));
    const data = apiData(fakeApi({ organizations: { updateContact } }), investee);
    await expect(data.updateContact({ email: 'a@b.co', phone: '+234 800' })).resolves.toEqual({
      ok: true,
      notice: 'contact_saved',
    });
    expect(updateContact).toHaveBeenCalledWith('org-i', { email: 'a@b.co', phone: '+234 800' });
  });

  it("turns the caller's own alert emails on and off, saying which it now is (ADR-041)", async () => {
    const update = vi.fn((body: { alertEmails: boolean }) => Promise.resolve(body));
    const data = apiData(fakeApi({ notifications: { update } }), investee);
    await expect(data.updateNotificationPreferences({ alertEmails: true })).resolves.toEqual({
      ok: true,
      notice: 'alert_emails_on',
    });
    await expect(data.updateNotificationPreferences({ alertEmails: false })).resolves.toEqual({
      ok: true,
      notice: 'alert_emails_off',
    });
    expect(update.mock.calls).toEqual([[{ alertEmails: true }], [{ alertEmails: false }]]);
  });
});

describe('milestones', () => {
  const fieldError = (field: string, code = 'invalid_value') =>
    new PrudentApiError(
      400,
      { code: 'validation_failed', message: 'x', fields: [{ field, code, message: 'x' }] } as never,
      'corr-1',
    );

  it('names the rule a field error stands for, so the form can say what to fix', () => {
    expect(milestoneRefusal(fieldError('dueDate'))).toEqual({ ok: false, error: 'due_outside_term' });
    expect(milestoneRefusal(fieldError('targetAmount'))).toEqual({
      ok: false,
      error: 'target_above_capital',
    });
    expect(milestoneRefusal(fieldError('reportId'))).toEqual({ ok: false, error: 'report_not_citable' });
    expect(milestoneRefusal(fieldError('title'))).toEqual({ ok: false, error: 'nothing_changed' });
    // A length or format problem is not one of those rules: it stays the general refusal.
    expect(milestoneRefusal(fieldError('title', 'too_long'))).toEqual({
      ok: false,
      error: 'validation_failed',
    });
    expect(milestoneRefusal(apiError(409, 'milestone_not_open'))).toEqual({
      ok: false,
      error: 'milestone_not_open',
    });
  });

  it('sends each kind only its own target', async () => {
    const set = vi.fn(() => Promise.resolve({ id: 'm-1' }));
    const data = apiData(fakeApi({ milestones: { set } }), prudent);
    const base = { title: 'T', dueDate: '2027-01-10' };
    await data.setMilestone('tx-1', { kind: 'procurement', ...base, targetVolume: '100', targetAmount: '5' });
    await data.setMilestone('tx-1', { kind: 'repayment', ...base, targetAmount: '300', targetVolume: '9' });
    await data.setMilestone('tx-1', { kind: 'activity', ...base, description: 'Lease signed' });
    expect(set.mock.calls).toEqual([
      ['tx-1', { kind: 'procurement', ...base, targetVolume: '100' }],
      ['tx-1', { kind: 'repayment', ...base, targetAmount: '300' }],
      ['tx-1', { kind: 'activity', ...base, description: 'Lease signed' }],
    ]);
  });

  it('confirms with the cited report, and leaves an empty note out', async () => {
    const achieve = vi.fn(() => Promise.resolve({}));
    const data = apiData(fakeApi({ milestones: { achieve } }), prudent);
    expect(await data.confirmMilestone('m-1', 'r-1')).toEqual({ ok: true, notice: 'milestone_confirmed' });
    expect(achieve).toHaveBeenCalledWith('m-1', { reportId: 'r-1' });
  });
});

describe('transactions', () => {
  const fieldError = (field: string) =>
    new PrudentApiError(
      400,
      {
        code: 'validation_failed',
        message: 'x',
        fields: [{ field, code: 'invalid_value', message: 'x' }],
      } as never,
      'corr-1',
    );

  it('names what blocks a change of terms, so the form says where to look', () => {
    expect(transactionRefusal(fieldError('changes'))).toEqual({ ok: false, error: 'nothing_changed' });
    expect(transactionRefusal(fieldError('maturityDate'))).toEqual({
      ok: false,
      error: 'maturity_before_start',
    });
    expect(transactionRefusal(fieldError('changes.maturityDate'))).toEqual({
      ok: false,
      error: 'maturity_conflict',
    });
    expect(transactionRefusal(fieldError('changes.startDate'))).toEqual({
      ok: false,
      error: 'start_conflict',
    });
    expect(transactionRefusal(fieldError('changes.capitalDeployed'))).toEqual({
      ok: false,
      error: 'capital_conflict',
    });
    expect(transactionRefusal(apiError(409, 'transaction_term_locked'))).toEqual({
      ok: false,
      error: 'transaction_term_locked',
    });
  });

  it('opens a transaction in naira and returns its id; a correction and an amendment say which they were', async () => {
    const create = vi.fn(() => Promise.resolve({ id: 'tx-9' }));
    const amend = vi.fn(() => Promise.resolve({}));
    const data = apiData(fakeApi({ transactions: { create, amend } }), prudent);
    const input = {
      reference: 'TX-9',
      investeeOrganizationId: 'e',
      investorOrganizationId: 'i',
      agreementReference: 'A',
      commodity: 'Maize',
      unit: 'tonne',
      capitalDeployed: '100',
      expectedVolume: '1',
      procurementPrice: '1',
      projectedSalePrice: '1',
      startDate: '2027-01-01',
      maturityDate: '2027-02-01',
      deviationThresholdBps: 1000,
    };
    expect(await data.createTransaction(input)).toEqual({
      ok: true,
      notice: 'transaction_opened',
      id: 'tx-9',
    });
    expect(create).toHaveBeenCalledWith({ ...input, currency: 'NGN' });
    expect(
      await data.amendTransaction('tx-9', { kind: 'correction', reason: 'r', changes: { unit: 'bag' } }),
    ).toEqual({ ok: true, notice: 'transaction_corrected' });
    expect(
      await data.amendTransaction('tx-9', {
        kind: 'amendment',
        amendmentReference: 'V',
        effectiveDate: '2027-01-15',
        changes: { unit: 'bag' },
      }),
    ).toEqual({ ok: true, notice: 'transaction_amended' });
  });
});

describe('organisations and people', () => {
  const fields = (...f: [string, string][]) =>
    new PrudentApiError(
      400,
      {
        code: 'validation_failed',
        message: 'x',
        fields: f.map(([field, code]) => ({ field, code, message: 'x' })),
      } as never,
      'corr-1',
    );

  it('names the rule behind a field refusal', () => {
    expect(organizationRefusal(fields(['name', 'invalid_value']))).toEqual({
      ok: false,
      error: 'name_taken',
    });
    expect(organizationRefusal(fields(['registrationNumber', 'invalid_value']))).toEqual({
      ok: false,
      error: 'registration_invalid',
    });
    expect(organizationRefusal(fields(['registrationType', 'invalid_value']))).toEqual({
      ok: false,
      error: 'registration_invalid',
    });
    expect(organizationRefusal(fields(['registrationNumber', 'invalid_format']))).toEqual({
      ok: false,
      error: 'registration_invalid',
    });
    expect(organizationRefusal(fields(['reason', 'invalid_value']))).toEqual({
      ok: false,
      error: 'nothing_changed',
    });
    expect(organizationRefusal(fields(['role', 'invalid_value']))).toEqual({
      ok: false,
      error: 'role_not_for_organization',
    });
    expect(organizationRefusal(fields(['contact.phone', 'invalid_format']))).toEqual({
      ok: false,
      error: 'invalid_phone',
    });
    expect(organizationRefusal(apiError(409, 'membership_last_admin'))).toEqual({
      ok: false,
      error: 'membership_last_admin',
    });
  });

  it('routes each status change to its own endpoint, and invites with the display name', async () => {
    const ok = () => vi.fn(() => Promise.resolve({ id: 'x' }));
    const organizations = { suspend: ok(), reactivate: ok(), archive: ok() };
    const memberships = { suspend: ok(), reactivate: ok(), end: ok() };
    const invitations = { create: ok() };
    const data = apiData(fakeApi({ organizations, memberships, invitations }), prudent);
    expect(await data.setOrganizationStatus('o-1', 'archive', 'Wound up')).toEqual({
      ok: true,
      notice: 'organization_archived_now',
    });
    expect(organizations.archive).toHaveBeenCalledWith('o-1', 'Wound up');
    expect(organizations.suspend).not.toHaveBeenCalled();
    expect(await data.setMembershipStatus('m-1', 'end', 'Left')).toEqual({
      ok: true,
      notice: 'membership_ended_now',
    });
    expect(memberships.end).toHaveBeenCalledWith('m-1', 'Left');
    await data.invite({ email: 'a@b.ng', name: 'Ada', organizationId: 'o-1', role: 'investor' });
    expect(invitations.create).toHaveBeenCalledWith({
      email: 'a@b.ng',
      displayName: 'Ada',
      organizationId: 'o-1',
      role: 'investor',
    });
  });
});
