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
