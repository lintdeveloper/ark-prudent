import { z } from 'zod';

/**
 * Prudent Monitoring wire contracts (ADR-023, ADR-024).
 *
 * MONEY: every amount is an integer in the currency's smallest unit (kobo for NGN), sent as a
 * string of digits, with `currency` in the same object. Inside the system it is a bigint (Postgres
 * BIGINT, TypeScript bigint); JSON has no bigint type and its numbers are exact only to 2^53, so the
 * string is how a bigint travels. Field names carry no unit suffix.
 */
const AMOUNT_PATTERN = /^[0-9]{1,19}$/;
/** The largest value a PostgreSQL bigint column holds. */
const BIGINT_MAX = 9_223_372_036_854_775_807n;
const INVALID_AMOUNT = { params: { fieldCode: 'invalid_amount' } } as const;

/** A money amount on the wire: kobo, as a string of digits. JSON numbers are refused. */
export const MoneySchema = z.custom<string>((v) => typeof v === 'string' && AMOUNT_PATTERN.test(v), {
  message: 'must be a whole number of kobo, sent as a string of digits',
  ...INVALID_AMOUNT,
});
/** A money INPUT: a positive amount the database can store. */
export const PositiveMoneySchema = MoneySchema.refine((v) => BigInt(v) > 0n && BigInt(v) <= BIGINT_MAX, {
  message: 'must be greater than zero and at most 9223372036854775807 kobo',
  ...INVALID_AMOUNT,
});
export const DecimalSchema = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'a decimal with up to 3 places');
export const IsoDateSchema = z.iso.date();
export const TimestampSchema = z.string();
/** A quantity INPUT: a positive decimal with up to 3 places. */
export const PositiveDecimalSchema = DecimalSchema.refine((v) => Number(v) > 0, 'must be greater than zero');

/** An organization's category. `type`, lowercase, as Stripe, Paystack and GitHub name a category. */
export const ORGANIZATION_TYPES = ['prudent', 'investor', 'investee'] as const;
export type OrganizationType = (typeof ORGANIZATION_TYPES)[number];

export const OrganizationSchema = z.object({
  id: z.uuid(),
  type: z.enum(ORGANIZATION_TYPES),
  name: z.string(),
  status: z.enum(['active', 'suspended', 'archived']),
  createdAt: TimestampSchema,
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const OrganizationRefSchema = z.object({ id: z.uuid(), name: z.string() });

/** GET /v1/me: who the caller is, as resolved from the database (not from the token alone). */
export const MeSchema = z.object({
  user: z.object({ id: z.uuid(), displayName: z.string() }),
  organization: OrganizationSchema,
  role: z.string(),
});
export type Me = z.infer<typeof MeSchema>;

export const MembershipSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  email: z.string().nullable(),
  displayName: z.string(),
  role: z.string(),
  status: z.enum(['active', 'suspended', 'ended']),
  effectiveFrom: TimestampSchema,
  effectiveTo: TimestampSchema.nullable(),
  /** Why and when the status last changed (suspended, reactivated or ended); null if it never has. */
  statusReason: z.string().nullable(),
  statusChangedAt: TimestampSchema.nullable(),
});
export type Membership = z.infer<typeof MembershipSchema>;

export const MembershipStatusRequestSchema = z
  .object({ reason: z.string().trim().min(1).max(1000) })
  .strict();
export const ChangeMembershipRequestSchema = z
  .object({
    role: z.enum(['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee']),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();
export type ChangeMembershipRequest = z.infer<typeof ChangeMembershipRequestSchema>;

export const ReportRefSchema = z.object({ id: z.uuid(), reference: z.string(), revision: z.number().int() });

/** The latest PUBLISHED verification on a transaction; drafts never move it (A3). */
export const VerifiedMetricsSchema = z
  .object({
    verifiedVolume: z.string(),
    expectedVolume: z.string(),
    shortfallBps: z.number().int(),
    report: ReportRefSchema,
    publishedAt: TimestampSchema,
  })
  .nullable();
export type VerifiedMetrics = z.infer<typeof VerifiedMetricsSchema>;

export const TransactionSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(['active', 'closed']),
  investee: OrganizationRefSchema,
  investor: OrganizationRefSchema,
  commodity: z.string(),
  unit: z.string(),
  currency: z.string(),
  capitalDeployed: MoneySchema,
  principalRepaid: MoneySchema,
  outstandingPrincipal: MoneySchema,
  expectedVolume: DecimalSchema,
  procurementPrice: MoneySchema,
  projectedSalePrice: MoneySchema,
  startDate: IsoDateSchema,
  maturityDate: IsoDateSchema,
  deviationThresholdBps: z.number().int(),
  verified: VerifiedMetricsSchema,
  /**
   * Set once the transaction is closed (ADR-033): when, by whom and why. A closed transaction is
   * final; its financing investor keeps read-only sight of it.
   */
  closed: z
    .object({ at: TimestampSchema, by: z.object({ id: z.uuid(), name: z.string() }), reason: z.string() })
    .nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Transaction = z.infer<typeof TransactionSchema>;

/** POST /v1/transactions/:id/close (ADR-033). */
export const CloseTransactionRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
export type CloseTransactionRequest = z.infer<typeof CloseTransactionRequestSchema>;

export const CreateTransactionRequestSchema = z
  .object({
    reference: z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/, 'uppercase letters, digits and hyphens (3-40)'),
    investeeOrganizationId: z.uuid(),
    investorOrganizationId: z.uuid(),
    commodity: z.string().trim().min(1).max(60),
    unit: z.string().trim().min(1).max(20).default('tonne'),
    /** NGN only in this release, so no total ever adds naira to another currency. */
    currency: z.literal('NGN').default('NGN'),
    capitalDeployed: PositiveMoneySchema,
    expectedVolume: PositiveDecimalSchema,
    procurementPrice: PositiveMoneySchema,
    projectedSalePrice: PositiveMoneySchema,
    startDate: IsoDateSchema,
    maturityDate: IsoDateSchema,
    deviationThresholdBps: z.number().int().min(0).max(10_000),
    agreementReference: z.string().trim().min(1).max(80),
  })
  .strict();
export type CreateTransactionRequest = z.infer<typeof CreateTransactionRequestSchema>;

export const AccessGrantSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  investor: OrganizationRefSchema,
  agreementReference: z.string(),
  status: z.enum(['active', 'ended']),
  effectiveFrom: z.string(),
  effectiveTo: z.string().nullable(),
  endedAt: z.string().nullable(),
  endReason: z.string().nullable(),
  /**
   * How an ended grant ended: by the transaction's closure (its investor keeps read-only sight of
   * the closed transaction) or otherwise (sight ends). Null while active (ADR-033).
   */
  endKind: z.enum(['transaction_closed', 'access_ended']).nullable(),
  createdAt: TimestampSchema,
});
export type AccessGrant = z.infer<typeof AccessGrantSchema>;

export const RepaymentSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  amount: MoneySchema,
  currency: z.string(),
  receivedOn: IsoDateSchema,
  reference: z.string(),
  /**
   * `repayment`, or a `reversal` (ADR-034): a compensating entry for the whole of the repayment it
   * undoes. `amount` is always the positive size of the entry, so the principal repaid is the sum
   * of the repayments MINUS the sum of the reversals (`Transaction.principalRepaid` gives it).
   */
  kind: z.enum(['repayment', 'reversal']),
  /** On a reversal: the repayment it undoes, and why. */
  reverses: z.object({ repaymentId: z.uuid(), reason: z.string() }).nullable(),
  /** On a repayment that has been reversed: the reversal entry. */
  reversedBy: z.object({ reversalId: z.uuid(), reference: z.string() }).nullable(),
  /** Repayments are append-only, so a repayment has no updatedAt. */
  createdAt: TimestampSchema,
});
export type Repayment = z.infer<typeof RepaymentSchema>;

/** POST /v1/transactions/:id/repayments/:repaymentId/reversal (ADR-034). */
export const ReverseRepaymentRequestSchema = z
  .object({
    /** The reversal's own reference. Re-sending it for the same repayment returns the original. */
    reference: z.string().trim().min(1).max(80),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type ReverseRepaymentRequest = z.infer<typeof ReverseRepaymentRequestSchema>;

export const RecordRepaymentRequestSchema = z
  .object({
    amount: PositiveMoneySchema,
    receivedOn: IsoDateSchema,
    /** The receipt or bank reference. Re-sending the same reference returns the original entry. */
    reference: z.string().trim().min(1).max(80),
  })
  .strict();
export type RecordRepaymentRequest = z.infer<typeof RecordRepaymentRequestSchema>;

/** POST /v1/transactions/:id/repayments: the repayment, with its effect on the transaction nested. */
export const RecordedRepaymentSchema = RepaymentSchema.extend({
  transaction: z.object({
    id: z.uuid(),
    reference: z.string(),
    outstandingPrincipal: MoneySchema,
    currency: z.string(),
  }),
});
export type RecordedRepayment = z.infer<typeof RecordedRepaymentSchema>;

export const ExposureTotalsSchema = z.object({
  currency: z.string(),
  transactionCount: z.number().int(),
  capitalDeployed: MoneySchema,
  principalRepaid: MoneySchema,
  outstandingPrincipal: MoneySchema,
});

/** GET /v1/portfolio/exposure: an investor's (or investee's) own book. */
export const PortfolioExposureSchema = z.object({
  organization: OrganizationRefSchema,
  totals: ExposureTotalsSchema,
  transactions: z.array(
    z.object({
      id: z.uuid(),
      reference: z.string(),
      outstandingPrincipal: MoneySchema,
      currency: z.string(),
    }),
  ),
});
export type PortfolioExposure = z.infer<typeof PortfolioExposureSchema>;

/** GET /v1/book/exposure: Prudent's whole book, with a line per investor. */
export const BookExposureSchema = z.object({
  totals: ExposureTotalsSchema,
  byInvestor: z.array(OrganizationRefSchema.extend({ totals: ExposureTotalsSchema })),
});
export type BookExposure = z.infer<typeof BookExposureSchema>;

// ---------------------------------------------------------------------------------------------
// Monitoring reports (ADR-026)
// ---------------------------------------------------------------------------------------------

export const REPORT_STATUSES = ['draft', 'submitted', 'published', 'superseded'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export const FINDING_CATEGORIES = [
  'procurement',
  'storage',
  'logistics',
  'sales',
  'compliance',
  'other',
] as const;
export const FINDING_SEVERITIES = ['low', 'medium', 'high'] as const;
export const EVIDENCE_KINDS = ['document', 'photo', 'inspection_report'] as const;
/** Where a capture time or place came from: the device that took it, or a person typing it in. */
export const VALUE_SOURCES = ['device', 'entered'] as const;
export const EVIDENCE_CONTENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;

const text = (max: number) => z.string().trim().min(1).max(max);
export const PersonRefSchema = z.object({ id: z.uuid(), name: z.string() });

export const FindingSchema = z
  .object({
    category: z.enum(FINDING_CATEGORIES),
    severity: z.enum(FINDING_SEVERITIES),
    note: text(2000),
    /** What the investee declared, and what Prudent counted, in `unit`. */
    declaredQuantity: DecimalSchema.nullish(),
    verifiedQuantity: DecimalSchema.nullish(),
    unit: text(20).nullish(),
    /** Quality, grade or storage condition observed. */
    condition: text(500).nullish(),
  })
  .strict()
  .refine((f) => (f.declaredQuantity == null && f.verifiedQuantity == null) || f.unit != null, {
    message: 'a quantity needs a unit',
    path: ['unit'],
  });
export type Finding = z.infer<typeof FindingSchema>;

const reportContent = {
  periodStart: IsoDateSchema,
  periodEnd: IsoDateSchema,
  visitDates: z.array(IsoDateSchema).min(1).max(31),
  siteLocation: text(200),
  summary: text(5000),
  /** The procurement Prudent verified, in the transaction's unit. Drives the deviation alert. */
  verifiedVolume: DecimalSchema.nullish(),
  findings: z.array(FindingSchema).max(50),
};

export const CreateReportRequestSchema = z
  .object({
    ...reportContent,
    findings: reportContent.findings.default([]),
    /** Set to amend a published report: the new revision supersedes it when published. */
    supersedesReportId: z.uuid().optional(),
    amendmentReason: text(1000).optional(),
  })
  .strict()
  .refine((r) => (r.supersedesReportId === undefined) === (r.amendmentReason === undefined), {
    message: 'an amendment needs both supersedesReportId and amendmentReason',
    path: ['amendmentReason'],
  });
export type CreateReportRequest = z.infer<typeof CreateReportRequestSchema>;

export const UpdateReportRequestSchema = z
  .object({
    periodStart: reportContent.periodStart.optional(),
    periodEnd: reportContent.periodEnd.optional(),
    visitDates: reportContent.visitDates.optional(),
    siteLocation: reportContent.siteLocation.optional(),
    summary: reportContent.summary.optional(),
    verifiedVolume: reportContent.verifiedVolume,
    findings: reportContent.findings.optional(),
  })
  .strict()
  .refine((r) => Object.keys(r).length > 0, { message: 'nothing to change' });
export type UpdateReportRequest = z.infer<typeof UpdateReportRequestSchema>;

export const ReturnReportRequestSchema = z.object({ remarks: text(2000) }).strict();
export type ReturnReportRequest = z.infer<typeof ReturnReportRequestSchema>;

/** The publisher's attestation: a positive statement of whether the review found issues. */
export const PublishReportRequestSchema = z.object({ issuesFound: z.boolean() }).strict();
export type PublishReportRequest = z.infer<typeof PublishReportRequestSchema>;

/** The multipart fields sent with an evidence file (the file itself is the `file` part). */
export const EvidenceUploadFieldsSchema = z
  .object({
    kind: z.enum(EVIDENCE_KINDS),
    capturedAt: z.iso.datetime({ offset: true }).optional(),
    capturedAtSource: z.enum(VALUE_SOURCES).optional(),
    latitude: z.coerce.number().min(-90).max(90).optional(),
    longitude: z.coerce.number().min(-180).max(180).optional(),
    locationSource: z.enum(VALUE_SOURCES).optional(),
  })
  .strict()
  .refine((e) => (e.capturedAt === undefined) === (e.capturedAtSource === undefined), {
    message: 'capturedAt and capturedAtSource go together',
    path: ['capturedAtSource'],
  })
  .refine(
    (e) =>
      (e.latitude === undefined) === (e.longitude === undefined) &&
      (e.latitude === undefined) === (e.locationSource === undefined),
    { message: 'latitude, longitude and locationSource go together', path: ['locationSource'] },
  );
export type EvidenceUploadFields = z.infer<typeof EvidenceUploadFieldsSchema>;

export const EvidenceSchema = z.object({
  id: z.uuid(),
  reportId: z.uuid(),
  kind: z.enum(EVIDENCE_KINDS),
  fileName: z.string(),
  contentType: z.enum(EVIDENCE_CONTENT_TYPES),
  size: z.number().int(),
  sha256: z.string(),
  uploadedBy: PersonRefSchema,
  uploadedAt: TimestampSchema,
  capturedAt: TimestampSchema.nullable(),
  capturedAtSource: z.enum(VALUE_SOURCES).nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  locationSource: z.enum(VALUE_SOURCES).nullable(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

export const ReportReturnSchema = z.object({ by: PersonRefSchema, at: TimestampSchema, remarks: z.string() });

export const MonitoringReportSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  /** Readable and stable across revisions, e.g. PMR-2026-0001. */
  reference: z.string(),
  revision: z.number().int(),
  status: z.enum(REPORT_STATUSES),
  supersedesReportId: z.uuid().nullable(),
  supersededByReportId: z.uuid().nullable(),
  amendmentReason: z.string().nullable(),
  periodStart: IsoDateSchema,
  periodEnd: IsoDateSchema,
  visitDates: z.array(IsoDateSchema),
  siteLocation: z.string(),
  summary: z.string(),
  verifiedVolume: DecimalSchema.nullable(),
  unit: z.string(),
  findings: z.array(FindingSchema),
  evidence: z.array(EvidenceSchema),
  /** Returns to draft with the verifier's remarks. Prudent's review notes: empty for anyone else. */
  returns: z.array(ReportReturnSchema),
  history: z.object({
    createdBy: PersonRefSchema,
    createdAt: TimestampSchema,
    submittedBy: PersonRefSchema.nullable(),
    submittedAt: TimestampSchema.nullable(),
    publishedBy: PersonRefSchema.nullable(),
    publishedAt: TimestampSchema.nullable(),
    issuesFound: z.boolean().nullable(),
    supersededAt: TimestampSchema.nullable(),
  }),
  updatedAt: TimestampSchema,
});
export type MonitoringReport = z.infer<typeof MonitoringReportSchema>;

// --- Risk alerts and recommendations (ADR-027) -------------------------------------------------

/**
 * procurement_shortfall: a published report's verified volume below expectation (ADR-027).
 * adverse_price: the market price below the projected sale price by more than the threshold.
 * milestone_overdue: a milestone past its due date, unmet. manual: raised by Prudent (ADR-032).
 */
export const ALERT_RULES = ['procurement_shortfall', 'adverse_price', 'milestone_overdue', 'manual'] as const;
export type AlertRule = (typeof ALERT_RULES)[number];
export const ALERT_STATUSES = ['open', 'acknowledged', 'cleared', 'resolved'] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const ALERT_SEVERITIES = ['medium', 'high'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

/** What one published report showed for the alert's rule. `severity` is null when within threshold. */
export const AlertObservationSchema = z.object({
  report: ReportRefSchema,
  expectedVolume: z.string(),
  verifiedVolume: z.string(),
  deviationBps: z.number().int(),
  thresholdBps: z.number().int(),
  severity: z.enum(ALERT_SEVERITIES).nullable(),
  observedAt: TimestampSchema,
});
export type AlertObservation = z.infer<typeof AlertObservationSchema>;

/** The market reading behind an adverse_price alert, as of its latest evaluation. Kobo as strings. */
export const AlertMarketReadingSchema = z.object({
  perUnit: z.string(),
  projectedSalePrice: z.string(),
  procurementPrice: z.string(),
  priceVsProjectedBps: z.number().int(),
  priceVsProcurementBps: z.number().int(),
  origin: z.enum(['market', 'derived']),
  seriesCode: z.string(),
  period: IsoDateSchema,
});
export type AlertMarketReading = z.infer<typeof AlertMarketReadingSchema>;

/** The milestone behind a milestone_overdue alert, as of its latest evaluation. */
export const AlertMilestoneReadingSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  kind: z.string(),
  dueDate: IsoDateSchema,
  daysOverdue: z.number().int(),
});
export type AlertMilestoneReading = z.infer<typeof AlertMilestoneReadingSchema>;

export const RiskAlertSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  transactionReference: z.string(),
  rule: z.enum(ALERT_RULES),
  /** What the alert is about, in a line: the rule's name, the milestone's, or Prudent's own title. */
  title: z.string(),
  /** Prudent's account of what it saw (manual alerts); null otherwise. */
  detail: z.string().nullable(),
  status: z.enum(ALERT_STATUSES),
  severity: z.enum(ALERT_SEVERITIES),
  /** The threshold breached; null for a milestone or a manual alert, which have none. */
  thresholdBps: z.number().int().nullable(),
  unit: z.string(),
  /** Shortfall alerts: the latest published report's reading, and every reading. Empty otherwise. */
  latest: AlertObservationSchema.nullable(),
  observations: AlertObservationSchema.array(),
  market: AlertMarketReadingSchema.nullable(),
  milestone: AlertMilestoneReadingSchema.nullable(),
  /** The person who raised a manual alert; null for an alert the rules raised. */
  raisedBy: PersonRefSchema.nullable(),
  raisedAt: TimestampSchema,
  acknowledged: z
    .object({ by: PersonRefSchema, at: TimestampSchema, note: z.string().nullable() })
    .nullable(),
  /** Back within its condition: by a published report (shortfall), or on re-evaluation (scheduled rules). */
  cleared: z.object({ at: TimestampSchema, report: ReportRefSchema.nullable() }).nullable(),
  resolved: z.object({ by: PersonRefSchema, at: TimestampSchema, reason: z.string() }).nullable(),
  updatedAt: TimestampSchema,
});
export type RiskAlert = z.infer<typeof RiskAlertSchema>;

export const AlertListQuerySchema = z
  .object({ status: z.enum(ALERT_STATUSES).optional(), rule: z.enum(ALERT_RULES).optional() })
  .strict();

/** POST /v1/transactions/:id/alerts: Prudent raises an alert from what it saw (ADR-032). */
export const RaiseAlertRequestSchema = z
  .object({ title: text(200), detail: text(4000), severity: z.enum(ALERT_SEVERITIES) })
  .strict();
export type RaiseAlertRequest = z.infer<typeof RaiseAlertRequestSchema>;

/** What one run of the scheduled rules did. */
export const AlertEvaluationSchema = z.object({
  transactions: z.number().int(),
  raised: z.number().int(),
  observed: z.number().int(),
  cleared: z.number().int(),
  /** Transactions whose price could not be judged: no current market price, stale, or simulated. */
  priceUnjudged: z.number().int(),
  /** Transactions busy with another write (a publication, say): left for the next run. */
  skipped: z.number().int(),
  /** Transactions whose evaluation failed; logged, and retried next run. */
  failed: z.number().int(),
});
export type AlertEvaluation = z.infer<typeof AlertEvaluationSchema>;

/** `?status=&transactionId=` on GET /v1/reports, the book-wide list (ADR-032). */
export const ReportListQuerySchema = z
  .object({ status: z.enum(REPORT_STATUSES).optional(), transactionId: z.uuid().optional() })
  .strict();
export type ReportListQuery = z.infer<typeof ReportListQuerySchema>;
export const AcknowledgeAlertRequestSchema = z.object({ note: text(2000).optional() }).strict();
export type AcknowledgeAlertRequest = z.infer<typeof AcknowledgeAlertRequestSchema>;
export const ResolveAlertRequestSchema = z.object({ reason: text(2000) }).strict();
export type ResolveAlertRequest = z.infer<typeof ResolveAlertRequestSchema>;

export const RECOMMENDATION_PRIORITIES = ['low', 'medium', 'high'] as const;
export const RESPONSIBLE_PARTIES = ['investee', 'investor', 'prudent'] as const;
export const RECOMMENDATION_STATUSES = ['open', 'done', 'withdrawn'] as const;
/** `?status=&overdue=&responsibleParty=&transactionId=` on GET /v1/recommendations (ADR-032). */
export const RecommendationListQuerySchema = z
  .object({
    status: z.enum(RECOMMENDATION_STATUSES).optional(),
    overdue: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    responsibleParty: z.enum(RESPONSIBLE_PARTIES).optional(),
    transactionId: z.uuid().optional(),
  })
  .strict();
export type RecommendationListQuery = z.infer<typeof RecommendationListQuerySchema>;

export const CreateRecommendationRequestSchema = z
  .object({
    title: text(200),
    action: text(4000),
    priority: z.enum(RECOMMENDATION_PRIORITIES),
    responsibleParty: z.enum(RESPONSIBLE_PARTIES),
    dueDate: IsoDateSchema.optional(),
    alertId: z.uuid().optional(),
  })
  .strict()
  .refine((r) => r.responsibleParty !== 'investee' || r.dueDate !== undefined, {
    message: 'an action for the investee needs a due date',
    path: ['dueDate'],
  });
export type CreateRecommendationRequest = z.infer<typeof CreateRecommendationRequestSchema>;

export const RespondToRecommendationRequestSchema = z.object({ response: text(2000) }).strict();
export const CompleteRecommendationRequestSchema = z.object({ note: text(2000) }).strict();
export const WithdrawRecommendationRequestSchema = z.object({ reason: text(2000) }).strict();

export const RecommendationSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  alertId: z.uuid().nullable(),
  title: z.string(),
  action: z.string(),
  priority: z.enum(RECOMMENDATION_PRIORITIES),
  responsibleParty: z.enum(RESPONSIBLE_PARTIES),
  dueDate: IsoDateSchema.nullable(),
  status: z.enum(RECOMMENDATION_STATUSES),
  /** Open and past its due date. Computed when read (GIAS 15.2). */
  overdue: z.boolean(),
  createdBy: PersonRefSchema,
  createdAt: TimestampSchema,
  investeeResponse: z.object({ by: PersonRefSchema, at: TimestampSchema, text: z.string() }).nullable(),
  closed: z.object({ by: PersonRefSchema, at: TimestampSchema, note: z.string() }).nullable(),
});
export type Recommendation = z.infer<typeof RecommendationSchema>;
