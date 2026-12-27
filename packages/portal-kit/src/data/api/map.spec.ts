import { describe, expect, it } from 'vitest';
import {
  accessGrantView,
  alertView,
  amendmentView,
  marketView,
  milestoneView,
  organizationView,
  recommendationView,
  reportView,
  transactionDetail,
  txRef,
} from './map.js';
import {
  alert,
  entry,
  market,
  milestone,
  recommendation,
  report,
  repayment,
  transaction,
  TX,
  VERIFIER,
} from './fixtures.spec-data.js';
import { activityView } from './map.js';
import type { OrganizationProfile } from '@ark-prudent/contracts';

describe('transactionDetail', () => {
  it('turns the verified metrics into the panel: volume as a number, deviation as a percentage', () => {
    const t = transaction({
      verified: {
        verifiedVolume: '85.5',
        expectedVolume: '100',
        shortfallBps: 1450,
        report: { id: 'r1', reference: 'PMR-2026-0001', revision: 1 },
        publishedAt: '2026-11-28T10:00:00.000Z',
      },
    });
    const d = transactionDetail(t, 2, [repayment()]);
    expect(d.verified).toEqual({
      report: { id: 'r1', reference: 'PMR-2026-0001', publishedOn: '2026-11-28' },
      verifiedVolume: 85.5,
      procurementShortfallPct: 14.5,
    });
    expect(d.shortfallThresholdPct).toBe(10);
    expect(d.expectedVolume).toBe(100);
    expect(d.unresolvedAlerts).toBe(2);
    expect(d.repayments).toEqual([
      expect.objectContaining({
        reference: 'RCPT-001',
        amount: '2000000000',
        reverses: null,
        reversedBy: null,
      }),
    ]);
  });

  it('shows over-procurement as no shortfall rather than a negative one', () => {
    const t = transaction({
      verified: {
        verifiedVolume: '104',
        expectedVolume: '100',
        shortfallBps: -400,
        report: { id: 'r1', reference: 'PMR-1', revision: 1 },
        publishedAt: '2026-11-28T10:00:00.000Z',
      },
    });
    expect(transactionDetail(t, 0, []).verified?.procurementShortfallPct).toBe(0);
  });

  it('names who closed it and when, by date', () => {
    const t = transaction({
      status: 'closed',
      closed: { at: '2027-01-05T12:00:00.000Z', by: VERIFIER, reason: 'Repaid in full' },
    });
    expect(transactionDetail(t, 0, []).closed).toEqual({
      on: '2027-01-05',
      by: 'Vic Verifier',
      reason: 'Repaid in full',
    });
  });
});

const NO_LINKS = { supersedes: null, supersededBy: null };

describe('reportView', () => {
  const tx = txRef(transaction());

  it('carries the contributors the API sends, which the publish button checks (maker-checker)', () => {
    expect(reportView(report(), tx, NO_LINKS).contributors).toEqual([
      { id: report().contributors[0]!.id, name: 'Ada Analyst' },
    ]);
  });

  it('maps the history onto who and when', () => {
    const v = reportView(report(), tx, NO_LINKS);
    expect(v).toMatchObject({
      author: 'Ada Analyst',
      draftedOn: '2026-11-24',
      submittedOn: '2026-11-25',
      publishedOn: '2026-11-28',
      publishedBy: 'Vic Verifier',
      issuesFound: true,
      verifiedVolume: 85.5,
      visitDates: ['2026-11-20', '2026-11-24'],
      transaction: { reference: 'TXN-2026-0001', investee: 'Alpha Commodities', commodity: 'Sesame' },
    });
  });

  it('shows the last return remarks while the report is back in draft, and not once resubmitted', () => {
    const returns = [
      { by: VERIFIER, at: '2026-11-26T10:00:00.000Z', remarks: 'Count the second store' },
      { by: VERIFIER, at: '2026-11-27T10:00:00.000Z', remarks: 'Attach the photos' },
    ];
    expect(reportView(report({ status: 'draft', returns }), tx, NO_LINKS).returnRemarks).toBe(
      'Attach the photos',
    );
    expect(reportView(report({ status: 'submitted', returns }), tx, NO_LINKS).returnRemarks).toBeNull();
  });

  it('keeps a report that did not measure a volume as not measured, not zero', () => {
    expect(reportView(report({ verifiedVolume: null }), tx, NO_LINKS).verifiedVolume).toBeNull();
  });
});

describe('alertView', () => {
  const tx = txRef(transaction());

  it('writes each observation in words, with the report that made it', () => {
    expect(alertView(alert(), tx).observations).toEqual([
      {
        on: '2026-11-28',
        detail: '85 tonne procured of 100 tonne agreed — 15 % short against a 10 % threshold.',
        report: 'PMR-2026-0001',
      },
    ]);
  });

  it('says when a reading came back within the threshold', () => {
    const a = alert();
    a.observations[0] = { ...a.observations[0]!, verifiedVolume: '96', deviationBps: 400, severity: null };
    expect(alertView(a, tx).observations[0]!.detail).toMatch(/Now within the threshold\.$/);
  });

  it('carries a manual alert by who raised it and what they saw, not as an observation repeating it', () => {
    const a = alert({
      rule: 'manual',
      observations: [],
      detail: 'Warehouse roof damaged.',
      raisedBy: { id: 'user-analyst', name: 'Prudent Analyst' },
    });
    const v = alertView(a, tx);
    expect(v.observations).toEqual([]);
    expect(v.detail).toBe('Warehouse roof damaged.');
    expect(v.raisedBy).toBe('Prudent Analyst');
  });

  it('explains an adverse-price alert from its market reading, since its detail is null', () => {
    const a = alert({
      rule: 'adverse_price',
      observations: [],
      detail: null,
      updatedAt: '2026-12-02T06:00:00.000Z',
      market: {
        perUnit: '90000000',
        projectedSalePrice: '120000000',
        procurementPrice: '95000000',
        priceVsProjectedBps: -2500,
        priceVsProcurementBps: -526,
        origin: 'market',
        seriesCode: 'X',
        period: '2026-11-01',
      },
    });
    expect(alertView(a, tx).observations).toEqual([
      {
        on: '2026-12-02',
        detail:
          '₦900,000 / tonne for November 2026: -25 % against the projected sale price, -5.3 % against the procurement price.',
        report: null,
      },
    ]);
  });

  it('explains an overdue-milestone alert from its milestone reading', () => {
    const a = alert({
      rule: 'milestone_overdue',
      observations: [],
      detail: null,
      updatedAt: '2027-01-05T06:00:00.000Z',
      milestone: {
        id: TX,
        title: '100 t procured',
        kind: 'procurement',
        dueDate: '2026-12-31',
        daysOverdue: 5,
      },
    });
    expect(alertView(a, tx).observations).toEqual([
      { on: '2027-01-05', detail: '100 t procured: due 2026-12-31, 5 days overdue.', report: null },
    ]);
  });

  it('keeps the API status, cleared included', () => {
    expect(alertView(alert({ status: 'cleared' }), tx).status).toBe('cleared');
  });

  it('maps the resolution reason to the note the page shows', () => {
    const a = alert({
      status: 'resolved',
      resolved: { by: VERIFIER, at: '2026-12-05T10:00:00.000Z', reason: 'Back on volume' },
    });
    expect(alertView(a, tx).resolved).toEqual({
      by: 'Vic Verifier',
      on: '2026-12-05',
      note: 'Back on volume',
    });
  });
});

describe('recommendationView', () => {
  it('maps action, party and due date', () => {
    expect(recommendationView(recommendation(), 'TXN-2026-0001')).toMatchObject({
      detail: 'Contract one outside Kano.',
      responsible: 'investee',
      dueDate: '2027-01-15',
      recordedBy: 'Ada Analyst',
      recordedOn: '2026-11-28',
      transaction: { reference: 'TXN-2026-0001' },
    });
  });
});

describe('milestoneView', () => {
  it('reads progress from basis points', () => {
    expect(milestoneView(milestone())).toMatchObject({
      target: '100 t',
      progress: '85 t verified',
      progressPct: 85,
    });
  });
  it('labels a repayment target in naira, not kobo', () => {
    const m = milestone({
      kind: 'repayment',
      target: { volume: null, unit: null, amount: '5000000000', currency: 'NGN' },
      progress: { actual: '2000000000', progressBps: 4000, achievedOn: null, late: null, basis: null },
    });
    expect(milestoneView(m)).toMatchObject({
      target: '₦50,000,000',
      progress: '₦20,000,000 repaid',
      progressPct: 40,
    });
  });
  it('carries the basis as parts, a revision in its label, and the raw target for a revision form', () => {
    const met = milestone({
      status: 'achieved',
      progress: {
        actual: '130',
        progressBps: 10000,
        achievedOn: '2026-12-31',
        late: false,
        basis: {
          kind: 'report',
          report: { id: 'r-9', reference: 'PMR-2026-0009', revision: 2 },
          periodEnd: '2026-12-31',
          publishedAt: '2027-01-02T10:00:00.000Z',
        },
      },
    });
    expect(milestoneView(met)).toMatchObject({
      status: 'achieved',
      targetVolume: '100',
      targetAmount: null,
      achievedOn: '2026-12-31',
      late: false,
      basis: {
        kind: 'report',
        report: { id: 'r-9', reference: 'PMR-2026-0009 r2' },
        periodEnd: '2026-12-31',
      },
    });
    const repaid = milestone({
      kind: 'repayment',
      target: { volume: null, unit: null, amount: '5000000000', currency: 'NGN' },
      progress: {
        actual: '5000000000',
        progressBps: 10000,
        achievedOn: '2026-12-20',
        late: true,
        basis: { kind: 'repayment', repaymentId: 'p-1', receivedOn: '2026-12-20' },
      },
    });
    expect(milestoneView(repaid)).toMatchObject({
      targetAmount: '5000000000',
      late: true,
      basis: { kind: 'repayment', receivedOn: '2026-12-20' },
    });
  });
});

describe('marketView', () => {
  it('maps price, source, cover and the conversion it came through', () => {
    expect(marketView(market())).toEqual({
      commodity: 'Sesame',
      origin: 'market',
      basisNote: '',
      unit: 'tonne',
      pricePerTonne: '110000000',
      currency: 'NGN',
      sourcePrice: 'USD 720.5 / tonne at ₦1,520 / USD',
      source: 'World Bank Pink Sheet',
      sourceUrl: 'https://example.org/p',
      period: 'November 2026',
      fetchedAt: '2026-12-02T06:00:00.000Z',
      freshness: 'current',
      verifiedValue: '9350000000',
      coverPct: 117,
    });
  });
  it("gives the API's reason with no price, so the card says why instead of inventing one", () => {
    expect(
      marketView(
        market({ price: null, unavailable: { reason: 'no_fx_rate', message: 'No naira rate yet.' } }),
      ),
    ).toEqual({ unavailable: 'No naira rate yet.' });
  });
  it('carries a simulated origin through, so the card can say so', () => {
    const m = market();
    expect(marketView({ ...m, price: { ...m.price!, origin: 'simulated' } })).toMatchObject({
      origin: 'simulated',
    });
  });
  it('keeps cover null until a volume is verified', () => {
    expect(marketView(market({ markToMarket: null, coverRatioBps: null }))).toMatchObject({
      verifiedValue: null,
      coverPct: null,
    });
  });
});

describe('activityView', () => {
  it('writes a repayment in naira, with its reference', () => {
    expect(activityView(entry(), 'TXN-2026-0001')).toEqual({
      id: entry().id,
      on: '2026-12-01',
      actor: 'Ada Analyst',
      text: 'Recorded repayment RCPT-001: ₦20,000,000',
      transaction: 'TXN-2026-0001',
    });
  });
  it('names the system when no person did it', () => {
    expect(activityView(entry({ by: null, type: 'alert.cleared', details: {} }), 'T').actor).toBe('System');
  });
  it('still reads an event type it does not know', () => {
    expect(activityView(entry({ type: 'access_grant.ended', details: {} }), 'T').text).toBe(
      'access grant ended',
    );
  });
});

describe('organizationView', () => {
  it('takes the address from the profile and the verification as who, when and what', () => {
    const o = {
      id: 'o1',
      type: 'investee',
      name: 'Alpha',
      status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z',
      tradingName: null,
      country: 'NG',
      registration: { type: 'RC', number: '1234567' },
      taxId: '01234567-0001',
      address: '1 Kano Road',
      contact: { name: 'Ada Okafor', email: 'ops@alpha.ng', phone: null },
      commodities: ['Sesame'],
      verification: { by: VERIFIER, at: '2026-02-01T00:00:00.000Z', reference: 'KYB-1' },
      updatedAt: '2026-02-01T00:00:00.000Z',
    } as unknown as OrganizationProfile;
    expect(organizationView(o)).toEqual({
      id: 'o1',
      type: 'investee',
      name: 'Alpha',
      status: 'active',
      cacNumber: '1234567',
      verified: { by: 'Vic Verifier', on: '2026-02-01', reference: 'KYB-1' },
      contact: { email: 'ops@alpha.ng', phone: '', address: '1 Kano Road' },
      profile: {
        tradingName: null,
        country: 'NG',
        registration: { type: 'RC', number: '1234567' },
        taxId: '01234567-0001',
        contactName: 'Ada Okafor',
        commodities: ['Sesame'],
      },
    });
  });
});

describe('amendmentView', () => {
  it('shows each changed term in words: money in naira, the threshold in percent', () => {
    const view = amendmentView({
      id: 'a-1',
      sequence: 1,
      kind: 'amendment',
      reason: null,
      amendmentReference: 'VAR-2',
      effectiveDate: '2027-03-01',
      changes: {
        capitalDeployed: { from: '5000000000', to: '6000000000' },
        deviationThresholdBps: { from: 1000, to: 1250 },
        expectedVolume: { from: '120.000', to: '130.500' },
        maturityDate: { from: '2027-06-30', to: '2027-09-30' },
      },
      madeBy: { id: 'u-1', name: 'Ada Admin' },
      madeAt: '2027-03-01T10:00:00.000Z',
    });
    expect(view.changes).toEqual([
      { term: 'Capital deployed', from: '₦50,000,000', to: '₦60,000,000', date: false },
      { term: 'Shortfall threshold', from: '10%', to: '12.5%', date: false },
      { term: 'Expected volume', from: '120', to: '130.5', date: false },
      { term: 'Maturity date', from: '2027-06-30', to: '2027-09-30', date: true },
    ]);
    expect(view).toMatchObject({ by: 'Ada Admin', on: '2027-03-01', reference: 'VAR-2' });
  });
});

describe('accessGrantView', () => {
  it('says whether a grant ended at closure, which keeps read-only sight', () => {
    const grant = {
      id: 'g-1',
      transactionId: 't-1',
      investor: { id: 'i-1', name: 'Meridian' },
      agreementReference: 'AGR-1',
      status: 'ended' as const,
      effectiveFrom: '2026-10-01',
      effectiveTo: null,
      endedAt: '2027-04-01T09:00:00.000Z',
      endReason: 'Closed',
      endKind: 'transaction_closed' as const,
      createdAt: '2026-10-01T09:00:00.000Z',
    };
    expect(accessGrantView(grant).ended).toEqual({ on: '2027-04-01', reason: 'Closed', byClosure: true });
    expect(accessGrantView({ ...grant, endKind: 'access_ended' }).ended?.byClosure).toBe(false);
    expect(accessGrantView({ ...grant, status: 'active', endedAt: null, endKind: null }).ended).toBeNull();
  });
});
