import type {
  AccessGrant,
  Invitation,
  AuditEntry,
  AuditVerification,
  MarketExposure,
  MarketSeries,
  SeriesObservation,
  ActivityEntry,
  Membership,
  Milestone,
  MonitoringReport,
  OrganizationProfile,
  Recommendation,
  Repayment,
  RiskAlert,
  Transaction,
  TransactionAmendment,
  TransactionMarket,
} from '@ark-prudent/contracts';
export { needsAttention } from '../types.js';
import type {
  AccessGrantView,
  InvitationView,
  AuditEntryView,
  AuditVerificationView,
  MarketExposureView,
  ObservationView,
  SeriesView,
  ActivityView,
  AmendmentView,
  AlertView,
  MarketUnavailableView,
  MarketView,
  MilestoneView,
  OrganizationView,
  PersonView,
  ReportLink,
  RecommendationView,
  RepaymentView,
  ReportView,
  TransactionDetail,
  TransactionSummary,
} from '../types.js';

/**
 * The contracts, mapped onto the portal's view models. Pure functions: everything a page shows in
 * `api` mode passes through here, so this is where a wrong field would be wrong, and where the
 * tests look. Nothing here invents a value the API did not send.
 */

/** A timestamp's calendar date, as the pages show it. */
export const day = (at: string) => at.slice(0, 10);

/** Basis points to a percentage with one decimal, as the pages write it. */
export const pct = (bps: number) => Math.round(bps / 10) / 10;

const num = (decimal: string) => Number(decimal);

const naira = (kobo: string) =>
  `₦${(Number(BigInt(kobo)) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

export type TxRef = { id: string; reference: string; commodity: string; investee: string };

export const txRef = (t: Transaction): TxRef => ({
  id: t.id,
  reference: t.reference,
  commodity: t.commodity,
  investee: t.investee.name,
});

export function transactionSummary(t: Transaction, unresolvedAlerts: number): TransactionSummary {
  return {
    id: t.id,
    reference: t.reference,
    commodity: t.commodity,
    investee: t.investee,
    investor: t.investor,
    currency: 'NGN',
    capitalDeployed: t.capitalDeployed,
    principalRepaid: t.principalRepaid,
    outstandingPrincipal: t.outstandingPrincipal,
    startDate: t.startDate,
    maturityDate: t.maturityDate,
    status: t.status,
    unresolvedAlerts,
  };
}

export function repaymentView(r: Repayment): RepaymentView {
  return {
    id: r.id,
    reference: r.reference,
    amount: r.amount,
    receivedOn: r.receivedOn,
    kind: r.kind,
    reverses: r.reverses?.repaymentId ?? null,
    reversalReason: r.reverses?.reason ?? null,
    reversedBy: r.reversedBy?.reference ?? null,
  };
}

export function transactionDetail(
  t: Transaction,
  unresolvedAlerts: number,
  repayments: Repayment[],
): TransactionDetail {
  const v = t.verified;
  return {
    ...transactionSummary(t, unresolvedAlerts),
    expectedVolume: num(t.expectedVolume),
    unit: t.unit,
    procurementPrice: t.procurementPrice,
    projectedSalePrice: t.projectedSalePrice,
    shortfallThresholdPct: pct(t.deviationThresholdBps),
    verified: v
      ? {
          report: { id: v.report.id, reference: v.report.reference, publishedOn: day(v.publishedAt) },
          verifiedVolume: num(v.verifiedVolume),
          // The API's deviation is signed (over-procurement is negative); the panel shows a shortfall.
          procurementShortfallPct: Math.max(0, pct(v.shortfallBps)),
        }
      : null,
    repayments: repayments.map(repaymentView),
    closed: t.closed ? { on: day(t.closed.at), by: t.closed.by.name, reason: t.closed.reason } : null,
    terms: {
      commodity: t.commodity,
      unit: t.unit,
      capitalDeployed: t.capitalDeployed,
      expectedVolume: t.expectedVolume,
      procurementPrice: t.procurementPrice,
      projectedSalePrice: t.projectedSalePrice,
      startDate: t.startDate,
      maturityDate: t.maturityDate,
      deviationThresholdBps: t.deviationThresholdBps,
    },
  };
}

export function accessGrantView(g: AccessGrant): AccessGrantView {
  return {
    id: g.id,
    investor: { id: g.investor.id, name: g.investor.name },
    agreementReference: g.agreementReference,
    status: g.status,
    from: g.effectiveFrom.slice(0, 10),
    to: g.effectiveTo?.slice(0, 10) ?? null,
    ended: g.endedAt
      ? { on: day(g.endedAt), reason: g.endReason, byClosure: g.endKind === 'transaction_closed' }
      : null,
  };
}

const TERM_LABELS: Record<string, string> = {
  commodity: 'Commodity',
  unit: 'Unit',
  capitalDeployed: 'Capital deployed',
  expectedVolume: 'Expected volume',
  procurementPrice: 'Procurement price',
  projectedSalePrice: 'Projected sale price',
  startDate: 'Start date',
  maturityDate: 'Maturity date',
  deviationThresholdBps: 'Shortfall threshold',
};
const MONEY_TERMS = new Set(['capitalDeployed', 'procurementPrice', 'projectedSalePrice']);

/** One changed term in words: money in naira, the threshold in percent, everything else as stored. */
export function termValue(term: string, value: string | number): string {
  if (MONEY_TERMS.has(term)) return naira(String(value));
  if (term === 'deviationThresholdBps') return `${Number(value) / 100}%`;
  if (term === 'expectedVolume') return String(num(String(value)));
  return String(value);
}

export function amendmentView(a: TransactionAmendment): AmendmentView {
  return {
    id: a.id,
    sequence: a.sequence,
    kind: a.kind,
    reason: a.reason,
    reference: a.amendmentReference,
    effectiveDate: a.effectiveDate,
    changes: Object.entries(a.changes).map(([term, c]) => ({
      term: TERM_LABELS[term] ?? term,
      from: termValue(term, c.from),
      to: termValue(term, c.to),
      date: term === 'startDate' || term === 'maturityDate',
    })),
    by: a.madeBy.name,
    on: day(a.madeAt),
  };
}

/**
 * The remarks a draft was last returned with, while it is still a draft: once it is submitted again
 * the remarks have been answered.
 */
const openReturn = (r: MonitoringReport) =>
  r.status === 'draft' && r.returns.length > 0 ? r.returns[r.returns.length - 1]!.remarks : null;

export function reportView(
  r: MonitoringReport,
  tx: TxRef,
  links: { supersedes: ReportLink | null; supersededBy: ReportLink | null },
): ReportView {
  const h = r.history;
  return {
    id: r.id,
    reference: r.reference,
    revision: r.revision,
    version: r.updatedAt,
    transaction: tx,
    status: r.status,
    period: { from: r.periodStart, to: r.periodEnd },
    visitDates: r.visitDates,
    siteLocation: r.siteLocation,
    verifiedVolume: r.verifiedVolume === null ? null : num(r.verifiedVolume),
    unit: r.unit,
    summary: r.summary,
    findings: r.findings.map((f) => ({
      category: f.category,
      severity: f.severity,
      note: f.note,
      declaredQuantity: f.declaredQuantity ?? null,
      verifiedQuantity: f.verifiedQuantity ?? null,
      unit: f.unit ?? null,
      condition: f.condition ?? null,
    })),
    issuesFound: h.issuesFound,
    author: h.createdBy.name,
    draftedOn: day(h.createdAt),
    contributors: r.contributors,
    submittedOn: h.submittedAt ? day(h.submittedAt) : null,
    publishedOn: h.publishedAt ? day(h.publishedAt) : null,
    publishedBy: h.publishedBy?.name ?? null,
    supersededOn: h.supersededAt ? day(h.supersededAt) : null,
    returnRemarks: openReturn(r),
    supersedes: links.supersedes,
    supersededBy: links.supersededBy,
    amendmentReason: r.amendmentReason,
    evidence: r.evidence.map((e) => ({
      id: e.id,
      kind: e.kind,
      name: e.fileName,
      type: e.contentType,
      sizeBytes: e.size,
      addedBy: e.uploadedBy.name,
      addedOn: day(e.uploadedAt),
    })),
  };
}

/** What one observation says, in a sentence a person reads. */
function observationText(a: RiskAlert, o: RiskAlert['observations'][number]): string {
  const short = Math.max(0, pct(o.deviationBps));
  const within = o.severity === null ? ' Now within the threshold.' : '';
  return `${num(o.verifiedVolume)} ${a.unit} procured of ${num(o.expectedVolume)} ${a.unit} agreed — ${short} % short against a ${pct(o.thresholdBps)} % threshold.${within}`;
}

/**
 * What a rule without volume observations saw. Only procurement_shortfall carries observations; the
 * scheduled rules carry their latest reading (`market`, `milestone`) and leave `detail` null, so the
 * reading is the text. A manual alert is its own detail.
 */
function readingText(a: RiskAlert): AlertView['observations'] {
  const on = day(a.updatedAt);
  if (a.rule === 'adverse_price' && a.market) {
    const m = a.market;
    return [
      {
        on,
        detail: `${naira(m.perUnit)} / ${a.unit} for ${monthOf(m.period)}: ${pct(m.priceVsProjectedBps)} % against the projected sale price, ${pct(m.priceVsProcurementBps)} % against the procurement price.`,
        report: null,
      },
    ];
  }
  if (a.rule === 'milestone_overdue' && a.milestone) {
    const m = a.milestone;
    return [{ on, detail: `${m.title}: due ${m.dueDate}, ${m.daysOverdue} days overdue.`, report: null }];
  }
  // A manual alert's account is its `detail`, shown as what Prudent saw: repeating it here said it twice.
  return [];
}

export function alertView(a: RiskAlert, tx: TxRef): AlertView {
  const observations =
    a.observations.length > 0
      ? a.observations.map((o) => ({
          on: day(o.observedAt),
          detail: observationText(a, o),
          report: o.report.reference,
        }))
      : readingText(a);
  return {
    id: a.id,
    transaction: tx,
    rule: a.rule,
    title: a.title,
    severity: a.severity,
    status: a.status,
    raisedOn: day(a.raisedAt),
    raisedBy: a.raisedBy?.name ?? null,
    detail: a.detail,
    observations,
    cleared: a.cleared ? { on: day(a.cleared.at), report: a.cleared.report?.reference ?? null } : null,
    acknowledged: a.acknowledged
      ? { by: a.acknowledged.by.name, on: day(a.acknowledged.at), note: a.acknowledged.note }
      : null,
    resolved: a.resolved ? { by: a.resolved.by.name, on: day(a.resolved.at), note: a.resolved.reason } : null,
  };
}

export function recommendationView(r: Recommendation, reference: string): RecommendationView {
  return {
    id: r.id,
    transaction: { id: r.transactionId, reference },
    title: r.title,
    detail: r.action,
    priority: r.priority,
    responsible: r.responsibleParty,
    dueDate: r.dueDate,
    status: r.status,
    overdue: r.overdue,
    alertId: r.alertId,
    recordedBy: r.createdBy.name,
    recordedOn: day(r.createdAt),
    response: r.investeeResponse
      ? { by: r.investeeResponse.by.name, on: day(r.investeeResponse.at), text: r.investeeResponse.text }
      : null,
    closed: r.closed ? { by: r.closed.by.name, on: day(r.closed.at), note: r.closed.note } : null,
  };
}

function milestoneLabels(m: Milestone): { target: string; progress: string } {
  const p = m.progress;
  if (m.kind === 'procurement') {
    const unit = m.target.unit ?? 't';
    return {
      target: `${num(m.target.volume ?? '0')} ${unit}`,
      progress: `${num(p.actual ?? '0')} ${unit} verified`,
    };
  }
  if (m.kind === 'repayment')
    return {
      target: naira(m.target.amount ?? '0'),
      progress: `${naira(p.actual ?? '0')} repaid`,
    };
  return {
    target: 'Confirmed by Prudent',
    progress: m.confirmed
      ? `Confirmed by Prudent on ${day(m.confirmed.at)}`
      : m.cancelled
        ? `Cancelled: ${m.cancelled.reason}`
        : 'Awaiting Prudent’s confirmation',
  };
}

export function milestoneView(m: Milestone): MilestoneView {
  return {
    id: m.id,
    transaction: m.transaction,
    kind: m.kind,
    title: m.title,
    dueDate: m.dueDate,
    ...milestoneLabels(m),
    progressPct: Math.min(100, Math.max(0, Math.round((m.progress.progressBps ?? 0) / 100))),
    status: m.status,
    daysToDue: m.daysToDue,
    description: m.description,
    targetVolume: m.target.volume,
    targetAmount: m.target.amount,
    unit: m.target.unit,
    achievedOn: m.progress.achievedOn,
    late: m.progress.late,
    basis: basisOf(m.progress.basis),
    confirmed: m.confirmed
      ? {
          by: m.confirmed.by.name,
          on: day(m.confirmed.at),
          report: { id: m.confirmed.report.id, reference: reportLabel(m.confirmed.report) },
          note: m.confirmed.note,
        }
      : null,
    cancelled: m.cancelled
      ? { by: m.cancelled.by.name, on: day(m.cancelled.at), reason: m.cancelled.reason }
      : null,
    setBy: m.createdBy.name,
    setOn: day(m.createdAt),
  };
}

const reportLabel = (r: { reference: string; revision: number }) =>
  r.revision > 1 ? `${r.reference} r${r.revision}` : r.reference;

function basisOf(b: Milestone['progress']['basis']): MilestoneView['basis'] {
  if (!b) return null;
  if (b.kind === 'report')
    return {
      kind: 'report',
      report: { id: b.report.id, reference: reportLabel(b.report) },
      periodEnd: b.periodEnd,
    };
  return { kind: 'repayment', receivedOn: b.receivedOn };
}

/** The month a monthly observation is for, as the pages name it ("December 2026"). */
const monthOf = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** With no price, the API's reason for it: the card then says why instead of guessing a price. */
export function marketView(m: TransactionMarket): MarketView | MarketUnavailableView {
  const price = m.price;
  if (!price) return { unavailable: m.unavailable?.message ?? 'No market price is available.' };
  const c = price.conversion;
  return {
    commodity: m.commodity,
    origin: price.origin,
    basisNote: price.basisNote,
    unit: m.unit,
    pricePerTonne: price.perUnit,
    currency: 'NGN',
    sourcePrice: c
      ? `${c.sourceCurrency} ${num(c.sourceValue).toLocaleString('en-NG')} / ${m.unit} at ₦${num(c.rate).toLocaleString('en-NG')} / ${c.sourceCurrency}`
      : 'Quoted in naira',
    source: price.source.name,
    sourceUrl: price.source.url,
    period: monthOf(price.observation.period),
    fetchedOn: day(price.observation.retrievedAt),
    freshness: price.freshness.status,
    verifiedValue: m.markToMarket,
    coverPct: m.coverRatioBps === null ? null : Math.round(m.coverRatioBps / 100),
  };
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** What an audit entry says, in a sentence. Unknown kinds still read, as their own name. */
export function activityText(e: ActivityEntry): string {
  const d = e.details;
  const ref = str(d.reference);
  const amount = str(d.amount);
  const title = str(d.title);
  switch (e.type) {
    case 'transaction.created':
      return `Opened the transaction${ref ? ` ${ref}` : ''}`;
    case 'transaction.amended':
      return 'Amended the terms';
    case 'transaction.closed':
      return 'Closed the transaction';
    case 'repayment.recorded':
      return `Recorded repayment${ref ? ` ${ref}` : ''}${amount ? `: ${naira(amount)}` : ''}`;
    case 'repayment.reversed':
      return `Reversed repayment${str(d.repaymentReference) ? ` ${str(d.repaymentReference)}` : ''}`;
    case 'monitoring_report.drafted':
      return `Drafted ${ref ?? 'a monitoring report'}`;
    case 'monitoring_report.submitted':
      return `Submitted ${ref ?? 'a monitoring report'} for verification`;
    case 'monitoring_report.returned':
      return `Returned ${ref ?? 'a monitoring report'} to draft`;
    case 'monitoring_report.published':
      return `Published ${ref ?? 'a monitoring report'}`;
    case 'monitoring_report.superseded':
      return `Superseded ${ref ?? 'a monitoring report'}`;
    case 'alert.raised':
      return `Raised alert${title ? `: ${title}` : ''}`;
    case 'alert.observed':
      return 'Updated an alert from a new report';
    case 'alert.acknowledged':
      return 'Acknowledged an alert';
    case 'alert.cleared':
      return 'An alert came back within threshold';
    case 'alert.reopened':
      return 'An alert reopened';
    case 'alert.resolved':
      return 'Resolved an alert';
    case 'recommendation.recorded':
      return `Recorded recommendation${title ? `: ${title}` : ''}`;
    case 'recommendation.answered':
      return 'Answered a recommendation';
    case 'recommendation.closed':
      return 'Marked a recommendation done';
    case 'milestone.set':
      return `Set milestone${title ? `: ${title}` : ''}`;
    case 'milestone.achieved':
      return 'Confirmed a milestone';
    default:
      return e.type.replace(/[._]/g, ' ');
  }
}

export function activityView(e: ActivityEntry, transactionReference: string): ActivityView {
  return {
    id: e.id,
    on: day(e.at),
    actor: e.by?.name ?? 'System',
    text: activityText(e),
    transaction: transactionReference,
  };
}

export function organizationView(o: OrganizationProfile): OrganizationView {
  return {
    id: o.id,
    type: o.type,
    name: o.name,
    status: o.status,
    cacNumber: o.registration?.number ?? null,
    verified: o.verification
      ? { by: o.verification.by.name, on: day(o.verification.at), reference: o.verification.reference }
      : null,
    contact: { email: o.contact.email ?? '', phone: o.contact.phone ?? '', address: o.address ?? '' },
    profile: {
      tradingName: o.tradingName,
      country: o.country,
      registration: o.registration,
      taxId: o.taxId,
      contactName: o.contact.name,
      commodities: o.commodities,
    },
  };
}

export function invitationView(i: Invitation): InvitationView {
  return {
    id: i.id,
    email: i.email,
    name: i.displayName,
    organization: { id: i.organization.id, name: i.organization.name, type: i.organization.type },
    role: i.role,
    status: i.status,
    expiresOn: day(i.expiresAt),
    invitedBy: i.invitedBy.displayName,
    sentOn: day(i.createdAt),
  };
}

export function personView(m: Membership, organizationId: string): PersonView {
  return {
    id: m.userId,
    name: m.displayName,
    email: m.email ?? '',
    organizationId,
    role: m.role,
    status: m.status,
    membershipId: m.id,
    statusReason: m.statusReason,
  };
}

const coverPct = (bps: number | null) => (bps === null ? null : Math.round(bps / 100));
const sensitivityView = (list: { fallBps: number; loss: string }[]) =>
  list.map((x) => ({ fallPct: x.fallBps / 100, loss: x.loss }));

export function marketExposureView(e: MarketExposure): MarketExposureView {
  return {
    commodities: e.commodities.map((c) => ({
      commodity: c.commodity,
      unit: c.unit,
      transactions: c.transactions,
      verifiedVolume: num(c.verifiedVolume),
      markToMarket: c.markToMarket,
      outstanding: c.outstandingPrincipal,
      coverPct: coverPct(c.coverRatioBps),
      origins: [...c.origins],
      anyStale: c.anyStale,
      sensitivity: sensitivityView(c.sensitivity),
    })),
    totals: {
      markToMarket: e.totals.markToMarket,
      outstanding: e.totals.outstandingPrincipal,
      coverPct: coverPct(e.totals.coverRatioBps),
      includesSimulated: e.totals.includesSimulated,
      sensitivity: sensitivityView(e.totals.sensitivity),
    },
    notValued: e.notValued.map((n) => ({ ...n })),
  };
}

export function seriesView(s: MarketSeries): SeriesView {
  return {
    code: s.code,
    kind: s.kind,
    commodity: s.commodity,
    description: s.description,
    origin: s.origin,
    currency: s.currency,
    unit: s.unit,
    cadence: s.cadence,
    source: { name: s.source.name, url: s.source.url, licence: s.source.licenceNote },
    latest: s.latest
      ? {
          value: num(s.latest.value),
          period: s.latest.period,
          retrievedAt: s.latest.retrievedAt,
          freshness: s.latest.freshness.status,
          ageDays: s.latest.freshness.ageDays,
        }
      : null,
    fetch: {
      lastSuccessOn: s.fetch.lastSuccessAt ? day(s.fetch.lastSuccessAt) : null,
      lastError: s.fetch.lastError,
      failures: s.fetch.consecutiveFailures,
    },
  };
}

export function observationView(o: SeriesObservation): ObservationView {
  return {
    period: o.period,
    periodEnd: o.periodEnd,
    value: num(o.value),
    revision: o.revision,
    retrievedAt: o.retrievedAt,
  };
}

/** A payload value as text: strings and numbers as they are, anything else as compact JSON. */
export function fieldText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v === null || v === undefined) return '—';
  return JSON.stringify(v);
}

export function auditEntryView(e: AuditEntry): AuditEntryView {
  return {
    seq: e.seq,
    id: e.id,
    type: e.type,
    at: e.at,
    fields: Object.entries(e.payload).map(([key, value]) => ({ key, value: fieldText(value) })),
    hash: e.hash,
    prevHash: e.prevHash,
  };
}

export function auditVerificationView(v: AuditVerification): AuditVerificationView {
  return v.intact
    ? { intact: true, length: v.length, sealing: { ...v.sealing } }
    : { intact: false, brokenAt: v.brokenAt, reason: v.reason };
}
