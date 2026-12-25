import { z } from 'zod';
import {
  IsoDateSchema,
  PersonRefSchema,
  PositiveDecimalSchema,
  PositiveMoneySchema,
  TimestampSchema,
} from './primitives';
import { TransactionSchema } from './transactions';

/**
 * Corrections and amendments to a transaction's terms (ADR-031).
 *
 * A CORRECTION fixes a data-entry error and is true from the start: it carries a reason. An
 * AMENDMENT records a change the parties agreed: it carries the amendment's reference and the date
 * it takes effect. Either way the old and new value of every changed field is kept, and both
 * parties can read the history.
 */
export const AMENDMENT_KINDS = ['correction', 'amendment'] as const;
export type AmendmentKind = (typeof AMENDMENT_KINDS)[number];

export const TransactionTermChangesSchema = z
  .object({
    commodity: z.string().trim().min(1).max(60).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    capitalDeployed: PositiveMoneySchema.optional(),
    expectedVolume: PositiveDecimalSchema.optional(),
    procurementPrice: PositiveMoneySchema.optional(),
    projectedSalePrice: PositiveMoneySchema.optional(),
    startDate: IsoDateSchema.optional(),
    maturityDate: IsoDateSchema.optional(),
    deviationThresholdBps: z.number().int().min(0).max(10_000).optional(),
    /** Accepted only to be refused with `transaction_transfer_not_supported`: a new investor is a transfer. */
    investorOrganizationId: z.uuid().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'change at least one term' });
export type TransactionTermChanges = z.infer<typeof TransactionTermChangesSchema>;

export const AmendTransactionRequestSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('correction'),
      reason: z.string().trim().min(1).max(1000),
      changes: TransactionTermChangesSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('amendment'),
      amendmentReference: z.string().trim().min(1).max(80),
      effectiveDate: IsoDateSchema,
      reason: z.string().trim().min(1).max(1000).optional(),
      changes: TransactionTermChangesSchema,
    })
    .strict(),
]);
export type AmendTransactionRequest = z.infer<typeof AmendTransactionRequestSchema>;

const TermValueSchema = z.union([z.string(), z.number()]);
export const TransactionAmendmentSchema = z.object({
  id: z.uuid(),
  sequence: z.number().int(),
  kind: z.enum(AMENDMENT_KINDS),
  reason: z.string().nullable(),
  amendmentReference: z.string().nullable(),
  effectiveDate: IsoDateSchema.nullable(),
  /** Each changed term, old and new, in its wire form (money as kobo digits). */
  changes: z.record(z.string(), z.object({ from: TermValueSchema, to: TermValueSchema })),
  madeBy: PersonRefSchema,
  madeAt: TimestampSchema,
});
export type TransactionAmendment = z.infer<typeof TransactionAmendmentSchema>;

export const AmendTransactionResponseSchema = z.object({
  transaction: TransactionSchema,
  amendment: TransactionAmendmentSchema,
});
export type AmendTransactionResponse = z.infer<typeof AmendTransactionResponseSchema>;
