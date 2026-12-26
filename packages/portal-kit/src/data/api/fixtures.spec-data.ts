import type {
  ActivityEntry,
  Milestone,
  MonitoringReport,
  Recommendation,
  Repayment,
  RiskAlert,
  Transaction,
  TransactionMarket,
} from '@ark-prudent/contracts';

/** Contract-shaped records for the API source's tests: what the API sends, field for field. */

export const TX = '00000000-0000-4000-8000-0000000000a1';
export const TX2 = '00000000-0000-4000-8000-0000000000a2';
export const ANALYST = { id: '00000000-0000-4000-8000-0000000000b1', name: 'Ada Analyst' };
export const VERIFIER = { id: '00000000-0000-4000-8000-0000000000b2', name: 'Vic Verifier' };

export function transaction(over: Partial<Transaction> = {}): Transaction {
  return {
    id: TX,
    reference: 'TXN-2026-0001',
    status: 'active',
    investee: { id: '00000000-0000-4000-8000-0000000000c1', name: 'Alpha Commodities' },
    investor: { id: '00000000-0000-4000-8000-0000000000c2', name: 'Investor A' },
    commodity: 'Sesame',
    unit: 'tonne',
    currency: 'NGN',
    capitalDeployed: '10000000000',
    principalRepaid: '2000000000',
    outstandingPrincipal: '8000000000',
    expectedVolume: '100',
    procurementPrice: '95000000',
    projectedSalePrice: '120000000',
    startDate: '2026-10-01',
    maturityDate: '2027-03-31',
    deviationThresholdBps: 1000,
    verified: null,
    closed: null,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    ...over,
  };
}

export function report(over: Partial<MonitoringReport> = {}): MonitoringReport {
  return {
    id: '00000000-0000-4000-8000-0000000000d1',
    transactionId: TX,
    reference: 'PMR-2026-0001',
    revision: 1,
    status: 'published',
    supersedesReportId: null,
    supersededByReportId: null,
    amendmentReason: null,
    periodStart: '2026-10-01',
    periodEnd: '2026-11-25',
    visitDates: ['2026-11-20', '2026-11-24'],
    siteLocation: 'Kano warehouse',
    summary: 'Stock counted.',
    verifiedVolume: '85.500',
    unit: 'tonne',
    findings: [],
    evidence: [],
    returns: [],
    contributors: [ANALYST],
    history: {
      createdBy: ANALYST,
      createdAt: '2026-11-24T10:00:00.000Z',
      submittedBy: ANALYST,
      submittedAt: '2026-11-25T10:00:00.000Z',
      publishedBy: VERIFIER,
      publishedAt: '2026-11-28T10:00:00.000Z',
      issuesFound: true,
      supersededAt: null,
    },
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...over,
  };
}

export function alert(over: Partial<RiskAlert> = {}): RiskAlert {
  return {
    id: '00000000-0000-4000-8000-0000000000e1',
    transactionId: TX,
    transactionReference: 'TXN-2026-0001',
    rule: 'procurement_shortfall',
    title: 'Procurement below the agreed volume',
    detail: null,
    status: 'open',
    severity: 'high',
    thresholdBps: 1000,
    unit: 'tonne',
    latest: null,
    observations: [
      {
        report: { id: '00000000-0000-4000-8000-0000000000d1', reference: 'PMR-2026-0001', revision: 1 },
        expectedVolume: '100',
        verifiedVolume: '85',
        deviationBps: 1500,
        thresholdBps: 1000,
        severity: 'high',
        observedAt: '2026-11-28T10:00:00.000Z',
      },
    ],
    market: null,
    milestone: null,
    raisedBy: null,
    raisedAt: '2026-11-28T10:00:00.000Z',
    acknowledged: null,
    cleared: null,
    resolved: null,
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...over,
  };
}

export function recommendation(over: Partial<Recommendation> = {}): Recommendation {
  return {
    id: '00000000-0000-4000-8000-0000000000f1',
    transactionId: TX,
    alertId: null,
    title: 'Add a second supplier',
    action: 'Contract one outside Kano.',
    priority: 'high',
    responsibleParty: 'investee',
    dueDate: '2027-01-15',
    status: 'open',
    overdue: false,
    createdBy: ANALYST,
    createdAt: '2026-11-28T11:00:00.000Z',
    investeeResponse: null,
    closed: null,
    ...over,
  };
}

export function milestone(over: Partial<Milestone> = {}): Milestone {
  return {
    id: '00000000-0000-4000-8000-000000000101',
    transaction: { id: TX, reference: 'TXN-2026-0001' },
    kind: 'procurement',
    title: '100 t procured',
    description: null,
    dueDate: '2026-12-31',
    target: { volume: '100', unit: 't', amount: null, currency: null },
    status: 'upcoming',
    daysToDue: 5,
    progress: { actual: '85', progressBps: 8500, achievedOn: null, late: null, basis: null },
    confirmed: null,
    cancelled: null,
    createdBy: ANALYST,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    ...over,
  };
}

export function repayment(over: Partial<Repayment> = {}): Repayment {
  return {
    id: '00000000-0000-4000-8000-000000000201',
    transactionId: TX,
    amount: '2000000000',
    currency: 'NGN',
    receivedOn: '2026-12-01',
    reference: 'RCPT-001',
    kind: 'repayment',
    reverses: null,
    reversedBy: null,
    createdAt: '2026-12-01T09:00:00.000Z',
    ...over,
  };
}

export function market(over: Partial<TransactionMarket> = {}): TransactionMarket {
  return {
    transactionId: TX,
    reference: 'TXN-2026-0001',
    commodity: 'Sesame',
    unit: 'tonne',
    currency: 'NGN',
    price: {
      perUnit: '110000000',
      origin: 'market',
      basisNote: '',
      observation: {
        period: '2026-11-01',
        periodEnd: '2026-11-30',
        retrievedAt: '2026-12-02T06:00:00.000Z',
        retrievedFrom: 'live',
        revision: 1,
      },
      freshness: { status: 'current', ageDays: 3, staleAfterDays: 45 },
      source: {
        seriesCode: 'X',
        name: 'World Bank Pink Sheet',
        url: 'https://example.org/p',
        description: '',
        licenceNote: '',
      },
      conversion: {
        sourceValue: '720.5',
        sourceCurrency: 'USD',
        rate: '1520',
        rateMethod: 'period_average',
        rateFrom: '2026-11-01',
        rateTo: '2026-11-30',
        rateDays: 30,
        rateSeriesCode: 'NGN-USD',
        rateSourceName: 'CBN',
        rateStale: false,
      },
      derivation: null,
    },
    unavailable: null,
    procurementPrice: '95000000',
    projectedSalePrice: '120000000',
    marginPerUnit: '15000000',
    projectedMarginPerUnit: '25000000',
    priceVsProcurementBps: 1579,
    priceVsProjectedBps: -833,
    verifiedVolume: '85',
    markToMarket: '9350000000',
    outstandingPrincipal: '8000000000',
    coverRatioBps: 11688,
    headroomBps: 1444,
    sensitivity: [],
    history: [],
    ...over,
  };
}

export function entry(over: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    seq: '1',
    id: '00000000-0000-4000-8000-000000000301',
    type: 'repayment.recorded',
    at: '2026-12-01T09:00:00.000Z',
    by: ANALYST,
    details: { reference: 'RCPT-001', amount: '2000000000' },
    ...over,
  };
}
