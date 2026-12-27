import type { ErrorCode, OrganizationType } from '@ark-prudent/contracts';

/**
 * What the portals' pages read and do, as view models. Pages depend on THIS, never on a transport;
 * the Prudent API implements it (`data/api/`, ADR-018 §5). The shapes follow the contracts: a
 * field the API cannot supply does not exist here.
 *
 * Money is an integer string in kobo, as the API sends it; dates are ISO strings.
 */

export type Kobo = string;

export type OrganizationView = {
  id: string;
  type: OrganizationType;
  name: string;
  status: 'active' | 'suspended' | 'archived';
  cacNumber: string | null;
  verified: { by: string; on: string; reference: string } | null;
  contact: { email: string; phone: string; address: string };
  /** The profile as stored, for the edit form and the detail page (ADR-031). */
  profile: {
    tradingName: string | null;
    country: string;
    registration: { type: RegistrationType; number: string } | null;
    taxId: string | null;
    contactName: string | null;
    commodities: string[];
  };
};

export type RegistrationType = 'RC' | 'BN' | 'IT' | 'LLP' | 'LP';

/** What Prudent records about a company. Absent means "not given"; `null` on a change clears it. */
export type OrganizationInput = {
  name: string;
  tradingName: string | null;
  registrationType: RegistrationType | null;
  registrationNumber: string | null;
  taxId: string | null;
  address: string | null;
  contact: { name?: string | null; email?: string | null; phone?: string | null };
  commodities: string[];
};

/** A new organisation: what was given, and nothing for what was not (creating never clears). */
export type NewOrganizationInput = {
  type: 'investor' | 'investee';
  name: string;
  tradingName?: string;
  registrationType?: RegistrationType;
  registrationNumber?: string;
  taxId?: string;
  address?: string;
  contact?: { name?: string; email?: string; phone?: string };
  commodities?: string[];
  confirmDuplicate: boolean;
};

export type OrganizationChange = Partial<OrganizationInput> & { reason: string };

export type InvitationView = {
  id: string;
  email: string;
  name: string;
  organization: { id: string; name: string; type: OrganizationType };
  role: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresOn: string;
  invitedBy: string;
  sentOn: string;
};

export type PersonView = {
  id: string;
  name: string;
  email: string;
  organizationId: string;
  role: string;
  status: 'active' | 'suspended' | 'ended';
  /** The membership the actions act on: a person may have more than one over time. */
  membershipId: string;
  /** Why the status last changed, when it has. */
  statusReason: string | null;
};

export type RepaymentView = {
  id: string;
  reference: string;
  amount: Kobo;
  receivedOn: string;
  kind: 'repayment' | 'reversal';
  reverses: string | null;
  /** On a reversal: why the repayment it undoes was wrong. */
  reversalReason: string | null;
  reversedBy: string | null;
};

/** Who has contractual sight of a transaction, and how it ended (ADR-033). */
export type AccessGrantView = {
  id: string;
  investor: { id: string; name: string };
  agreementReference: string;
  status: 'active' | 'ended';
  from: string;
  to: string | null;
  ended: { on: string; reason: string | null; byClosure: boolean } | null;
};

/** A correction (a data-entry error, true from the start) or an amendment the parties agreed (ADR-031). */
export type AmendmentView = {
  id: string;
  sequence: number;
  kind: 'correction' | 'amendment';
  reason: string | null;
  reference: string | null;
  effectiveDate: string | null;
  /**
   * Each changed term, in words a person reads: "Capital deployed", "₦50,000,000" → "₦60,000,000".
   * A date stays ISO and is marked, so the screen formats it as it does every other date.
   */
  changes: { term: string; from: string; to: string; date: boolean }[];
  by: string;
  on: string;
};

/** A transaction's terms as the API takes them: money in kobo, volume and threshold exact. */
export type TransactionTerms = {
  commodity: string;
  unit: string;
  capitalDeployed: Kobo;
  expectedVolume: string;
  procurementPrice: Kobo;
  projectedSalePrice: Kobo;
  startDate: string;
  maturityDate: string;
  deviationThresholdBps: number;
};

export type NewTransactionInput = TransactionTerms & {
  reference: string;
  investeeOrganizationId: string;
  investorOrganizationId: string;
  agreementReference: string;
};

export type AmendmentInput =
  | { kind: 'correction'; reason: string; changes: Partial<TransactionTerms> }
  | {
      kind: 'amendment';
      amendmentReference: string;
      effectiveDate: string;
      reason?: string;
      changes: Partial<TransactionTerms>;
    };

export type TransactionSummary = {
  id: string;
  reference: string;
  commodity: string;
  investee: { id: string; name: string };
  investor: { id: string; name: string };
  currency: 'NGN';
  capitalDeployed: Kobo;
  principalRepaid: Kobo;
  outstandingPrincipal: Kobo;
  startDate: string;
  maturityDate: string;
  status: 'active' | 'closed';
  /** Unresolved alerts: open or acknowledged (`needsAttention`). Never labelled "open", which is one status. */
  unresolvedAlerts: number;
};

/** From the latest published report (ADR-027): the volume Prudent verified, against what was expected. */
export type VerifiedMetrics = {
  report: { id: string; reference: string; publishedOn: string };
  verifiedVolume: number;
  procurementShortfallPct: number;
} | null;

export type TransactionDetail = TransactionSummary & {
  expectedVolume: number;
  unit: string;
  procurementPrice: Kobo;
  projectedSalePrice: Kobo;
  shortfallThresholdPct: number;
  verified: VerifiedMetrics;
  repayments: RepaymentView[];
  closed: { on: string; by: string; reason: string } | null;
  /** The terms exactly as stored, for the amend form (the fields above are rounded for reading). */
  terms: TransactionTerms;
};

/** A person as the API cites one: by id (what rules compare) and name (what people read). */
export type PersonRef = { id: string; name: string };

export type ReportStatus = 'draft' | 'submitted' | 'published' | 'superseded';

export type EvidenceKind = 'document' | 'photo' | 'inspection_report';

export type EvidenceView = {
  id: string;
  kind: EvidenceKind;
  name: string;
  type: string;
  sizeBytes: number;
  addedBy: string;
  addedOn: string;
};

export type FindingCategory = 'procurement' | 'storage' | 'logistics' | 'sales' | 'compliance' | 'other';
export type FindingSeverity = 'low' | 'medium' | 'high';

/** One structured observation on a site visit. Quantities stay decimal STRINGS, as the API sends them. */
export type FindingView = {
  category: FindingCategory;
  severity: FindingSeverity;
  note: string;
  declaredQuantity: string | null;
  verifiedQuantity: string | null;
  unit: string | null;
  condition: string | null;
};

/** What a person writes into a report, read off a form: the API's report content, field for field. */
export type ReportContentInput = {
  periodStart: string;
  periodEnd: string;
  visitDates: string[];
  siteLocation: string;
  summary: string;
  /** Decimal string, up to 3 places; null when the visit did not measure it. */
  verifiedVolume: string | null;
};

/** A link to another revision of the same report. */
export type ReportLink = { id: string; reference: string; revision: number };

export type ReportView = {
  id: string;
  reference: string;
  revision: number;
  /** The API's `updatedAt`, as read: an edit names it, so one made from a stale page is refused. */
  version: string;
  transaction: { id: string; reference: string; commodity: string; investee: string };
  status: ReportStatus;
  period: { from: string; to: string };
  visitDates: string[];
  siteLocation: string;
  /** The procurement Prudent verified, in the transaction's unit; null when the visit did not measure it. */
  verifiedVolume: number | null;
  /** The transaction's unit, e.g. "t". */
  unit: string;
  summary: string;
  findings: FindingView[];
  issuesFound: boolean | null;
  author: string;
  draftedOn: string;
  /** Everyone who drafted, edited or submitted it: none of them may verify it (maker-checker). */
  contributors: PersonRef[];
  submittedOn: string | null;
  publishedOn: string | null;
  publishedBy: string | null;
  /** When a correction replaced this revision, if one has. */
  supersededOn: string | null;
  returnRemarks: string | null;
  /** The published revision this one corrects, and the one that corrected it. */
  supersedes: ReportLink | null;
  supersededBy: ReportLink | null;
  amendmentReason: string | null;
  evidence: EvidenceView[];
};

/** `cleared`: a later report brought the reading back within threshold; it may still be resolved. */
export type AlertStatus = 'open' | 'acknowledged' | 'cleared' | 'resolved';

/**
 * An alert still needing attention: open or acknowledged. A cleared one is back within threshold
 * and a resolved one is closed, so neither is counted as open anywhere: badges, lists, the book.
 */
export const needsAttention = (a: { status: AlertStatus }) =>
  a.status === 'open' || a.status === 'acknowledged';

/**
 * The alerts page's filters. `open` and `acknowledged` are statuses; `unresolved` is both together,
 * the aggregate every summary counts (transaction list, overview), so a summary always matches a filter.
 */
export type AlertFilter = 'unresolved' | 'open' | 'acknowledged' | 'resolved';

export const matchesAlertFilter = (filter: AlertFilter, a: { status: AlertStatus }) =>
  filter === 'unresolved' ? needsAttention(a) : a.status === filter;

/** Unresolved alerts per transaction: the count the transaction list shows. */
export function unresolvedByTransaction(
  alerts: ReadonlyArray<{ status: AlertStatus; transactionId: string }>,
) {
  const counts = new Map<string, number>();
  for (const a of alerts)
    if (needsAttention(a)) counts.set(a.transactionId, (counts.get(a.transactionId) ?? 0) + 1);
  return counts;
}

export type AlertView = {
  id: string;
  transaction: { id: string; reference: string; commodity: string; investee: string };
  rule: 'procurement_shortfall' | 'adverse_price' | 'milestone_overdue' | 'manual';
  title: string;
  severity: 'high' | 'medium';
  status: AlertStatus;
  raisedOn: string;
  /** Who raised a manual alert, and what they saw; null for one the rules raised. */
  raisedBy: string | null;
  detail: string | null;
  observations: { on: string; detail: string; report: string | null }[];
  /** Back within its condition: by a published report, or when the rules ran again. */
  cleared: { on: string; report: string | null } | null;
  acknowledged: { by: string; on: string; note: string | null } | null;
  resolved: { by: string; on: string; note: string } | null;
};

export type RecommendationView = {
  id: string;
  transaction: { id: string; reference: string };
  title: string;
  detail: string;
  priority: 'high' | 'medium' | 'low';
  responsible: 'investee' | 'prudent' | 'investor';
  /** Required when the investee is responsible: the API refuses an investee action without one. */
  dueDate: string | null;
  status: 'open' | 'done' | 'withdrawn';
  /** Open and past its due date, as the API computes it. */
  overdue: boolean;
  /** The alert it answers, if any. */
  alertId: string | null;
  recordedBy: string;
  recordedOn: string;
  /** The investee's one response (it agrees or not; it changes no status). */
  response: { by: string; on: string; text: string } | null;
  /** How it closed: done with a note confirming it, or withdrawn with a reason. */
  closed: { by: string; on: string; note: string } | null;
};

export type MilestoneView = {
  id: string;
  transaction: { id: string; reference: string };
  kind: 'procurement' | 'repayment' | 'activity';
  title: string;
  dueDate: string;
  target: string;
  progress: string;
  progressPct: number;
  status: 'upcoming' | 'overdue' | 'achieved' | 'cancelled';
  daysToDue: number;
  description: string | null;
  /** The raw target, for a revision form: a volume in `unit`, or kobo. */
  targetVolume: string | null;
  targetAmount: Kobo | null;
  unit: string | null;
  /** When the verified record shows it met, and whether that was after the due date. */
  achievedOn: string | null;
  late: boolean | null;
  /** What the progress figure rests on: the current verified report, or the crossing repayment. */
  basis:
    | { kind: 'report'; report: { id: string; reference: string }; periodEnd: string }
    | { kind: 'repayment'; receivedOn: string }
    | null;
  /** An activity confirmed by Prudent, citing a published report. */
  confirmed: {
    by: string;
    on: string;
    report: { id: string; reference: string };
    note: string | null;
  } | null;
  cancelled: { by: string; on: string; reason: string } | null;
  setBy: string;
  setOn: string;
};

export type MilestoneInput = {
  kind: MilestoneView['kind'];
  title: string;
  description?: string;
  dueDate: string;
  /** Procurement only: a decimal volume in the transaction's unit. */
  targetVolume?: string;
  /** Repayment only. */
  targetAmount?: Kobo;
};

/** A change to an open milestone: only what differs is sent, and the reason is always required. */
export type MilestoneRevision = {
  title?: string;
  description?: string | null;
  dueDate?: string;
  targetVolume?: string;
  targetAmount?: Kobo;
  reason: string;
};

export type MarketView = {
  commodity: string;
  /** A market quote, one derived from a benchmark, or a simulated one (assessment §4: say so). */
  origin: 'market' | 'derived' | 'simulated';
  /** How the price was arrived at, in the API's words. */
  basisNote: string;
  /** The transaction's unit, e.g. "tonne". */
  unit: string;
  pricePerTonne: Kobo;
  currency: 'NGN';
  sourcePrice: string;
  source: string;
  sourceUrl: string;
  period: string;
  fetchedAt: string;
  freshness: 'current' | 'stale';
  /** The verified volume at today's price; null until a report verifies a volume. */
  verifiedValue: Kobo | null;
  /** That value against the outstanding principal (100 = fully covered); null with no value. */
  coverPct: number | null;
};

/** No price for the transaction's commodity, with the API's reason. Never shown as zero. */
export type MarketUnavailableView = { unavailable: string };

/** A fall in price and what it would take off the mark-to-market (ADR-028). */
export type SensitivityView = { fallPct: number; loss: Kobo };

/** The book's (or an investor's) commodity exposure at today's prices, over ACTIVE transactions. */
export type MarketExposureView = {
  commodities: {
    commodity: string;
    unit: string;
    transactions: number;
    verifiedVolume: number;
    markToMarket: Kobo;
    outstanding: Kobo;
    coverPct: number | null;
    origins: string[];
    anyStale: boolean;
    sensitivity: SensitivityView[];
  }[];
  totals: {
    markToMarket: Kobo;
    outstanding: Kobo;
    coverPct: number | null;
    includesSimulated: boolean;
    sensitivity: SensitivityView[];
  };
  /** Transactions not valued, and why. */
  notValued: { transactionId: string; reference: string; reason: string }[];
};

/** A price series: where it comes from, its latest value and how fresh it is, and how fetching goes. */
export type SeriesView = {
  code: string;
  kind: 'commodity' | 'fx';
  commodity: string;
  description: string;
  origin: 'market' | 'simulated';
  currency: string;
  unit: string;
  cadence: 'daily' | 'monthly';
  source: { name: string; url: string; licence: string };
  latest: {
    value: number;
    period: string;
    retrievedAt: string;
    freshness: 'current' | 'stale';
    ageDays: number;
  } | null;
  fetch: { lastSuccessOn: string | null; lastError: string | null; failures: number };
};

export type ObservationView = {
  period: string;
  periodEnd: string;
  value: number;
  revision: number;
  retrievedAt: string;
};

/** One entry of the tenant's hash-chained audit trail (ADR-010, ADR-032), as recorded. */
export type AuditEntryView = {
  seq: string;
  id: string;
  type: string;
  at: string;
  /** The event's own fields, each as text; nested values as JSON. */
  fields: { key: string; value: string }[];
  hash: string;
  prevHash: string;
};

export type AuditSealingView = {
  configured: boolean;
  seals: number;
  sealedThrough: string | null;
  sealedAt: string | null;
  unsealed: number;
};
export type AuditVerificationView =
  | { intact: true; length: number; sealing: AuditSealingView }
  | { intact: false; brokenAt: string; reason: string };

export type ActivityView = {
  id: string;
  on: string;
  actor: string;
  text: string;
  transaction: string | null;
};

export type Portfolio = {
  transactionCount: number;
  capitalDeployed: Kobo;
  principalRepaid: Kobo;
  outstandingPrincipal: Kobo;
  currency: 'NGN';
};

/**
 * Checks the portal makes on a form BEFORE asking the API. Everything the API refuses is one of its
 * own error codes (`ErrorCode`, from the contracts' catalogue), so the portal never invents a state
 * the API cannot report.
 */
export const FORM_ERROR_CODES = [
  'missing_fields',
  'invalid_amount',
  'invalid_volume',
  'invalid_email',
  'remarks_required',
  'note_required',
  'due_date_required',
  'invalid_date',
  'invalid_period',
  'invalid_finding',
  'reason_required',
  'file_required',
  'file_too_large',
  'file_type_not_allowed',
  'stale_form',
  'response_required',
  'too_long',
  'invalid_target',
  'target_not_applicable',
  'due_outside_term',
  'target_above_capital',
  'report_not_citable',
  'nothing_changed',
  'invalid_reference',
  'invalid_threshold',
  'maturity_before_start',
  'maturity_conflict',
  'start_conflict',
  'capital_conflict',
  'amendment_details_required',
  'invalid_phone',
  'name_taken',
  'registration_invalid',
  'role_not_for_organization',
] as const;
export type FormErrorCode = (typeof FORM_ERROR_CODES)[number];
export type ActionError = ErrorCode | FormErrorCode;

/** The result of an action: a notice CODE to show, or a refusal with the API's own error code. */
export type ActionResult = { ok: true; notice: string } | { ok: false; error: ActionError };

export type Viewer = {
  userId: string;
  name: string;
  organizationId: string;
  type: OrganizationType;
  role: string;
};

export interface PortalData {
  portfolio(): Promise<Portfolio>;
  transactions(): Promise<TransactionSummary[]>;
  transaction(id: string): Promise<TransactionDetail | undefined>;
  reports(filter?: { status?: ReportStatus; transactionId?: string }): Promise<ReportView[]>;
  report(id: string): Promise<ReportView | undefined>;
  alerts(filter?: { status?: AlertStatus; transactionId?: string }): Promise<AlertView[]>;
  alert(id: string): Promise<AlertView | undefined>;
  recommendations(filter?: { transactionId?: string; alertId?: string }): Promise<RecommendationView[]>;
  milestones(filter?: { transactionId?: string }): Promise<MilestoneView[]>;
  milestone(id: string): Promise<MilestoneView | undefined>;
  accessGrants(transactionId: string): Promise<AccessGrantView[]>;
  /** Invitations, newest first; a Prudent administrator's view only. */
  invitations(filter?: { status?: InvitationView['status'] }): Promise<InvitationView[]>;
  createOrganization(input: NewOrganizationInput): Promise<ActionResult & { id?: string }>;
  updateOrganization(id: string, change: OrganizationChange): Promise<ActionResult>;
  verifyOrganization(id: string, reference: string): Promise<ActionResult>;
  setOrganizationStatus(
    id: string,
    to: 'suspend' | 'reactivate' | 'archive',
    reason: string,
  ): Promise<ActionResult>;
  invite(input: { email: string; name: string; organizationId: string; role: string }): Promise<ActionResult>;
  resendInvitation(id: string): Promise<ActionResult>;
  revokeInvitation(id: string): Promise<ActionResult>;
  changeRole(membershipId: string, role: string, reason: string): Promise<ActionResult>;
  setMembershipStatus(
    membershipId: string,
    to: 'suspend' | 'reactivate' | 'end',
    reason: string,
  ): Promise<ActionResult>;
  /** Exposure at today's prices over the active transactions the viewer can see. */
  marketExposure(): Promise<MarketExposureView>;
  marketSeries(): Promise<SeriesView[]>;
  /** One series' observations, oldest first; undefined for an unknown series. */
  observations(code: string, range?: { from?: string; to?: string }): Promise<ObservationView[] | undefined>;
  /** One page of the audit trail after `cursor` (a sequence number), oldest first. Administrators only. */
  audit(query?: {
    type?: string;
    cursor?: string;
  }): Promise<{ items: AuditEntryView[]; nextCursor: string | null }>;
  verifyAudit(): Promise<AuditVerificationView>;
  /**
   * The trail and its seals as a file to verify offline (ADR-042), recorded in the trail as
   * `audit.exported`; undefined when the API refuses this person.
   */
  exportAudit(): Promise<{ bytes: Uint8Array; contentType: string; fileName: string | null } | undefined>;
  amendments(transactionId: string): Promise<AmendmentView[]>;
  createTransaction(input: NewTransactionInput): Promise<ActionResult & { id?: string }>;
  amendTransaction(id: string, input: AmendmentInput): Promise<ActionResult>;
  /** An administrator closes it once nothing is outstanding or open (ADR-033). */
  closeTransaction(id: string, reason: string): Promise<ActionResult>;
  /** A compensating entry for the whole repayment, with its own reference (ADR-034). */
  reverseRepayment(
    transactionId: string,
    repaymentId: string,
    input: { reference: string; reason: string },
  ): Promise<ActionResult>;
  market(transactionId: string): Promise<MarketView | MarketUnavailableView | undefined>;
  activity(filter?: { transactionId?: string; limit?: number }): Promise<ActivityView[]>;
  organizations(filter?: { type?: OrganizationType }): Promise<OrganizationView[]>;
  organization(id: string): Promise<OrganizationView | undefined>;
  people(organizationId: string): Promise<PersonView[]>;

  submitReport(id: string): Promise<ActionResult>;
  returnReport(id: string, remarks: string): Promise<ActionResult>;
  publishReport(id: string, issuesFound: boolean): Promise<ActionResult>;
  createReport(input: {
    transactionId: string;
    visitDate: string;
    siteLocation: string;
    verifiedVolume: number;
    summary: string;
  }): Promise<ActionResult & { id?: string }>;
  /** Replaces a draft's content; its findings and evidence are left as they are. */
  /** `expected` is the version the form was read at; the API refuses `report_changed` if it moved. */
  updateReport(id: string, input: ReportContentInput, expected: string): Promise<ActionResult>;
  /** A new draft revision of a published report, carrying its findings forward. */
  amendReport(
    previousId: string,
    input: ReportContentInput & { amendmentReason: string },
  ): Promise<ActionResult & { id?: string }>;
  addFinding(reportId: string, finding: FindingView): Promise<ActionResult>;
  /**
   * Removes one finding. `expected` is the finding as the page showed it: if the list changed since
   * (someone else edited it), nothing is removed rather than the wrong one.
   */
  removeFinding(reportId: string, index: number, expected: FindingView): Promise<ActionResult>;
  attachEvidence(reportId: string, file: File, kind: EvidenceKind): Promise<ActionResult>;
  /** The stored bytes of one evidence file, or undefined when it is not there for this person. */
  evidenceContent(
    reportId: string,
    evidenceId: string,
  ): Promise<{ bytes: Uint8Array; contentType: string; fileName: string | null } | undefined>;
  acknowledgeAlert(id: string, note: string): Promise<ActionResult>;
  resolveAlert(id: string, note: string): Promise<ActionResult>;
  /** `amount` is already parsed and positive, in kobo: the action validated the form. */
  recordRepayment(
    transactionId: string,
    input: { reference: string; amount: Kobo; receivedOn: string },
  ): Promise<ActionResult>;
  setMilestone(transactionId: string, input: MilestoneInput): Promise<ActionResult & { id?: string }>;
  reviseMilestone(id: string, input: MilestoneRevision): Promise<ActionResult>;
  /** An activity, confirmed by citing a published report on its transaction. */
  confirmMilestone(id: string, reportId: string, note?: string): Promise<ActionResult>;
  cancelMilestone(id: string, reason: string): Promise<ActionResult>;
  addRecommendation(
    transactionId: string,
    input: {
      title: string;
      detail: string;
      priority: 'high' | 'medium' | 'low';
      responsible: 'investee' | 'prudent' | 'investor';
      /** Required for an investee action (the form checks it first). */
      dueDate?: string;
      /** The alert it answers. */
      alertId?: string;
    },
  ): Promise<ActionResult>;
  /** Prudent raises an alert from what it saw (a manual alert). */
  raiseAlert(
    transactionId: string,
    input: { title: string; detail: string; severity: 'medium' | 'high' },
  ): Promise<ActionResult & { id?: string }>;
  /** Runs the scheduled alert rules now (an administrator's action). */
  runAlertRules(): Promise<ActionResult>;
  /** `reason` says why it no longer stands; the API refuses an empty one. */
  withdrawRecommendation(id: string, reason: string): Promise<ActionResult>;
  /** The investee's one response, agreeing or not. */
  respondToRecommendation(id: string, response: string): Promise<ActionResult>;
  /** `note` says how the action was confirmed; the API refuses an empty one. */
  completeRecommendation(id: string, note: string): Promise<ActionResult>;
  /** The organisation's own contact details. The address is Prudent's to change, with a reason. */
  updateContact(input: { email: string; phone: string }): Promise<ActionResult>;
  /** The caller's own email preferences (ADR-041): everything off until they turn it on. */
  notificationPreferences(): Promise<{ alertEmails: boolean }>;
  /** Turns the caller's own alert emails on or off. */
  updateNotificationPreferences(input: { alertEmails: boolean }): Promise<ActionResult>;
}
