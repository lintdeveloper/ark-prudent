import type { ErrorCode, OrganizationType } from '@ark-prudent/contracts';

/**
 * What the portals' pages read and do, as view models. Pages depend on THIS, never on a transport:
 * today the source is the in-memory sample book (`demo`), and wiring the API is a second source
 * that maps the contracts onto these same shapes — no page changes.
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
};

export type PersonView = {
  id: string;
  name: string;
  email: string;
  organizationId: string;
  role: string;
  status: 'active' | 'suspended' | 'ended';
};

export type RepaymentView = {
  id: string;
  reference: string;
  amount: Kobo;
  receivedOn: string;
  kind: 'repayment' | 'reversal';
  reverses: string | null;
  reversedBy: string | null;
  recordedBy: string;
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
  openAlerts: number;
};

export type VerifiedMetrics = {
  report: { id: string; reference: string; publishedOn: string };
  procuredVolume: number;
  stockOnHand: number;
  procurementShortfallPct: number;
} | null;

export type TransactionDetail = TransactionSummary & {
  agreementReference: string;
  expectedVolume: number;
  unit: 'tonne';
  procurementPrice: Kobo;
  projectedSalePrice: Kobo;
  shortfallThresholdPct: number;
  verified: VerifiedMetrics;
  repayments: RepaymentView[];
  closed: { on: string; by: string; reason: string } | null;
};

/** A person as the API cites one: by id (what rules compare) and name (what people read). */
export type PersonRef = { id: string; name: string };

export type ReportStatus = 'draft' | 'submitted' | 'published' | 'superseded';

export type EvidenceView = {
  id: string;
  name: string;
  type: string;
  sizeBytes: number;
  addedBy: string;
  addedOn: string;
};

export type ReportView = {
  id: string;
  reference: string;
  revision: number;
  transaction: { id: string; reference: string; commodity: string; investee: string };
  status: ReportStatus;
  period: { from: string; to: string };
  visitDate: string;
  procuredVolume: number;
  stockOnHand: number;
  summary: string;
  issuesFound: boolean | null;
  author: string;
  /** Everyone who drafted, edited or submitted it: none of them may verify it (maker-checker). */
  contributors: PersonRef[];
  submittedOn: string | null;
  publishedOn: string | null;
  publishedBy: string | null;
  returnRemarks: string | null;
  supersedes: string | null;
  amendmentReason: string | null;
  evidence: EvidenceView[];
};

export type AlertStatus = 'open' | 'acknowledged' | 'resolved';

export type AlertView = {
  id: string;
  transaction: { id: string; reference: string; commodity: string; investee: string };
  rule: 'procurement_shortfall' | 'repayment_overdue' | 'price_stale';
  title: string;
  severity: 'high' | 'medium' | 'low';
  status: AlertStatus;
  raisedOn: string;
  observations: { on: string; detail: string; report: string | null }[];
  acknowledged: { by: string; on: string; note: string } | null;
  resolved: { by: string; on: string; note: string } | null;
};

export type RecommendationView = {
  id: string;
  transaction: { id: string; reference: string };
  title: string;
  detail: string;
  priority: 'high' | 'medium' | 'low';
  responsible: 'investee' | 'prudent' | 'investor';
  status: 'open' | 'done';
  recordedBy: string;
  recordedOn: string;
  /** How it was confirmed, once done. */
  closureNote: string | null;
};

export type MilestoneView = {
  id: string;
  transaction: { id: string; reference: string };
  kind: 'procurement_volume' | 'principal_repayment' | 'activity';
  title: string;
  dueDate: string;
  target: string;
  progress: string;
  progressPct: number;
  status: 'upcoming' | 'overdue' | 'achieved' | 'cancelled';
  daysToDue: number;
};

export type MarketView = {
  commodity: string;
  pricePerTonne: Kobo;
  currency: 'NGN';
  sourcePrice: string;
  source: string;
  sourceUrl: string;
  period: string;
  fetchedOn: string;
  freshness: 'current' | 'stale';
  stockValue: Kobo;
  coverPct: number;
};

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

/** The result of an action: a notice CODE to show, or a refusal with the API's own error code. */
/**
 * Checks the portal makes on a form BEFORE asking the data source, the same for the sample book
 * and the API. Everything a data source refuses is an API error code (`ErrorCode`, from the
 * contracts' catalogue), so the portal never invents a state the API cannot report.
 */
export const FORM_ERROR_CODES = [
  'missing_fields',
  'invalid_amount',
  'invalid_volume',
  'invalid_email',
  'remarks_required',
  'note_required',
] as const;
export type FormErrorCode = (typeof FORM_ERROR_CODES)[number];
export type ActionError = ErrorCode | FormErrorCode;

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
  recommendations(filter?: { transactionId?: string }): Promise<RecommendationView[]>;
  milestones(filter?: { transactionId?: string }): Promise<MilestoneView[]>;
  market(transactionId: string): Promise<MarketView | undefined>;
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
    procuredVolume: number;
    stockOnHand: number;
    summary: string;
  }): Promise<ActionResult & { id?: string }>;
  acknowledgeAlert(id: string, note: string): Promise<ActionResult>;
  resolveAlert(id: string, note: string): Promise<ActionResult>;
  /** `amount` is already parsed and positive, in kobo: the action validated the form. */
  recordRepayment(
    transactionId: string,
    input: { reference: string; amount: Kobo; receivedOn: string },
  ): Promise<ActionResult>;
  addRecommendation(
    transactionId: string,
    input: {
      title: string;
      detail: string;
      priority: 'high' | 'medium' | 'low';
      responsible: 'investee' | 'prudent' | 'investor';
    },
  ): Promise<ActionResult>;
  /** `note` says how the action was confirmed; the API refuses an empty one. */
  completeRecommendation(id: string, note: string): Promise<ActionResult>;
  updateContact(input: { email: string; phone: string; address: string }): Promise<ActionResult>;
}
