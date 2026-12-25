import { z } from 'zod';
import { OrganizationRefSchema } from './organizations';
import {
  DecimalSchema,
  IsoDateSchema,
  MoneySchema,
  PositiveDecimalSchema,
  PositiveMoneySchema,
  ReportRefSchema,
  TimestampSchema,
} from './primitives';

/** Transactions, access grants, the repayment ledger and exposure (ADR-023, ADR-026, ADR-033, ADR-034). */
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
