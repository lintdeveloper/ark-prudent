import { z } from 'zod';

/**
 * Prudent Monitoring wire contracts (ADR-023). Money crosses the wire as a string of integer kobo,
 * never a JSON number: a number loses precision above 2^53 and invites floating-point arithmetic.
 */
export const KoboSchema = z.string().regex(/^\d{1,19}$/, 'an integer amount in kobo, as a string');
export const DecimalSchema = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'a decimal with up to 3 places');
export const IsoDateSchema = z.iso.date();

/** The largest value a PostgreSQL bigint column holds. */
const BIGINT_MAX = 9_223_372_036_854_775_807n;
/** A money INPUT: a positive integer amount in kobo that the database can store. */
export const PositiveKoboSchema = KoboSchema.refine(
  (v) => BigInt(v) > 0n && BigInt(v) <= BIGINT_MAX,
  'must be greater than zero and at most 9223372036854775807 kobo',
);
/** A quantity INPUT: a positive decimal with up to 3 places. */
export const PositiveDecimalSchema = DecimalSchema.refine((v) => Number(v) > 0, 'must be greater than zero');

export const ORGANIZATION_KINDS = ['PRUDENT', 'INVESTOR', 'INVESTEE'] as const;
export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number];

export const OrganizationSchema = z.object({
  id: z.uuid(),
  kind: z.enum(ORGANIZATION_KINDS),
  name: z.string(),
  status: z.enum(['active', 'suspended']),
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const OrganizationRefSchema = z.object({ id: z.uuid(), name: z.string() });

/** GET /v1/me: who the caller is, as resolved from the database (not from the token alone). */
export const MeSchema = z.object({
  user: z.object({ id: z.uuid(), subject: z.string(), displayName: z.string() }),
  organization: OrganizationSchema,
  role: z.string(),
});
export type Me = z.infer<typeof MeSchema>;

export const MembershipSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  subject: z.string(),
  displayName: z.string(),
  role: z.string(),
  status: z.enum(['active', 'suspended', 'ended']),
  effectiveFrom: z.string(),
  effectiveTo: z.string().nullable(),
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
  capitalDeployedKobo: KoboSchema,
  principalRepaidKobo: KoboSchema,
  outstandingPrincipalKobo: KoboSchema,
  expectedVolume: DecimalSchema,
  procurementPriceKobo: KoboSchema,
  projectedSalePriceKobo: KoboSchema,
  startDate: IsoDateSchema,
  maturityDate: IsoDateSchema,
  deviationThresholdBps: z.number().int(),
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
    capitalDeployedKobo: PositiveKoboSchema,
    expectedVolume: PositiveDecimalSchema,
    procurementPriceKobo: PositiveKoboSchema,
    projectedSalePriceKobo: PositiveKoboSchema,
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
});
export type AccessGrant = z.infer<typeof AccessGrantSchema>;

export const RepaymentSchema = z.object({
  id: z.uuid(),
  transactionId: z.uuid(),
  amountKobo: KoboSchema,
  receivedOn: IsoDateSchema,
  reference: z.string(),
  recordedAt: z.string(),
});
export type Repayment = z.infer<typeof RepaymentSchema>;

export const RecordRepaymentRequestSchema = z
  .object({
    amountKobo: PositiveKoboSchema,
    receivedOn: IsoDateSchema,
    /** The receipt or bank reference. Re-sending the same reference returns the original entry. */
    reference: z.string().trim().min(1).max(80),
  })
  .strict();
export type RecordRepaymentRequest = z.infer<typeof RecordRepaymentRequestSchema>;

export const RecordRepaymentResponseSchema = z.object({
  repayment: RepaymentSchema,
  replayed: z.boolean(),
  outstandingPrincipalKobo: KoboSchema,
});

export const ExposureTotalsSchema = z.object({
  currency: z.string(),
  transactionCount: z.number().int(),
  capitalDeployedKobo: KoboSchema,
  principalRepaidKobo: KoboSchema,
  outstandingPrincipalKobo: KoboSchema,
});

/** GET /v1/portfolio/exposure: an investor's (or investee's) own book. */
export const PortfolioExposureSchema = z.object({
  organization: OrganizationRefSchema,
  totals: ExposureTotalsSchema,
  transactions: z.array(
    z.object({ id: z.uuid(), reference: z.string(), outstandingPrincipalKobo: KoboSchema }),
  ),
});

/** GET /v1/book/exposure: Prudent's whole book, with a line per investor. */
export const BookExposureSchema = z.object({
  totals: ExposureTotalsSchema,
  byInvestor: z.array(OrganizationRefSchema.extend({ totals: ExposureTotalsSchema })),
});
