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
  status: z.enum(['active', 'suspended']),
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
});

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
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Transaction = z.infer<typeof TransactionSchema>;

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
  /** Repayments are append-only, so a repayment has no updatedAt. */
  createdAt: TimestampSchema,
});
export type Repayment = z.infer<typeof RepaymentSchema>;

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

/** GET /v1/book/exposure: Prudent's whole book, with a line per investor. */
export const BookExposureSchema = z.object({
  totals: ExposureTotalsSchema,
  byInvestor: z.array(OrganizationRefSchema.extend({ totals: ExposureTotalsSchema })),
});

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
