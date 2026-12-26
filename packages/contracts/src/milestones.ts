import { z } from 'zod';
import {
  IsoDateSchema,
  MoneySchema,
  PersonRefSchema,
  PositiveDecimalSchema,
  PositiveMoneySchema,
  ReportRefSchema,
  TimestampSchema,
} from './primitives';

/**
 * Milestones agreed on a transaction (ADR-030).
 *
 * - `procurement`: a verified volume by a date. Progress is the current verified volume.
 * - `repayment`: cumulative principal repaid by a date. Progress is the repayment ledger.
 * - `activity`: a commercial activity (an offtake contract, a warehouse inspection). Prudent marks
 *   it achieved by citing a published report.
 *
 * Unverified information never moves a milestone: drafts are never read.
 */
export const MILESTONE_KINDS = ['procurement', 'repayment', 'activity'] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];

/** Computed when read: due dates pass without anyone writing. */
export const MILESTONE_STATUSES = ['upcoming', 'overdue', 'achieved', 'cancelled'] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

// The bound applies to the input as sent, before trimming, so it bounds the request too.
const text = (max: number) => z.string().max(max).trim().min(1);
const common = {
  title: text(160),
  description: text(2000).optional(),
  dueDate: IsoDateSchema,
};

export const CreateMilestoneRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('procurement'), ...common, targetVolume: PositiveDecimalSchema }).strict(),
  z.object({ kind: z.literal('repayment'), ...common, targetAmount: PositiveMoneySchema }).strict(),
  z.object({ kind: z.literal('activity'), ...common }).strict(),
]);
export type CreateMilestoneRequest = z.infer<typeof CreateMilestoneRequestSchema>;

/** A change to an open milestone. The reason is recorded in the audit trail with the change. */
export const UpdateMilestoneRequestSchema = z
  .object({
    title: text(160).optional(),
    description: text(2000).nullable().optional(),
    dueDate: IsoDateSchema.optional(),
    targetVolume: PositiveDecimalSchema.optional(),
    targetAmount: PositiveMoneySchema.optional(),
    reason: text(2000),
  })
  .strict()
  .refine(
    (r) =>
      r.title !== undefined ||
      r.description !== undefined ||
      r.dueDate !== undefined ||
      r.targetVolume !== undefined ||
      r.targetAmount !== undefined,
    { message: 'change at least one field', path: ['title'] },
  );
export type UpdateMilestoneRequest = z.infer<typeof UpdateMilestoneRequestSchema>;

export const AchieveMilestoneRequestSchema = z
  .object({ reportId: z.uuid(), note: text(2000).optional() })
  .strict();
export type AchieveMilestoneRequest = z.infer<typeof AchieveMilestoneRequestSchema>;

export const CancelMilestoneRequestSchema = z.object({ reason: text(2000) }).strict();
export type CancelMilestoneRequest = z.infer<typeof CancelMilestoneRequestSchema>;

export const MilestoneListQuerySchema = z
  .object({ status: z.enum(MILESTONE_STATUSES).optional(), kind: z.enum(MILESTONE_KINDS).optional() })
  .strict();
export type MilestoneListQuery = z.infer<typeof MilestoneListQuerySchema>;

/** The verified record that a milestone's progress comes from. */
export const MilestoneBasisSchema = z.discriminatedUnion('kind', [
  /** The current verified report (latest period), for procurement and activities. */
  z.object({
    kind: z.literal('report'),
    report: ReportRefSchema,
    periodEnd: IsoDateSchema,
    publishedAt: TimestampSchema,
  }),
  /** The repayment that took the cumulative total to the target. */
  z.object({ kind: z.literal('repayment'), repaymentId: z.uuid(), receivedOn: IsoDateSchema }),
]);

export const MilestoneSchema = z.object({
  id: z.uuid(),
  transaction: z.object({ id: z.uuid(), reference: z.string() }),
  kind: z.enum(MILESTONE_KINDS),
  title: z.string(),
  description: z.string().nullable(),
  dueDate: IsoDateSchema,
  /** Volume in the transaction's unit, or an amount in kobo; null for an activity. */
  target: z.object({
    volume: z.string().nullable(),
    unit: z.string().nullable(),
    amount: MoneySchema.nullable(),
    currency: z.string().nullable(),
  }),
  status: z.enum(MILESTONE_STATUSES),
  /** Calendar days from today to the due date; negative once it has passed. */
  daysToDue: z.number().int(),
  progress: z.object({
    /** The verified volume, or the principal repaid, so far; null for an activity. */
    actual: z.string().nullable(),
    /** actual / target in basis points, capped at 10000; null for an activity. */
    progressBps: z.number().int().nullable(),
    /** When the verified record shows it met: the report's period end, or the repayment's date. */
    achievedOn: IsoDateSchema.nullable(),
    /** Met after the due date. */
    late: z.boolean().nullable(),
    basis: MilestoneBasisSchema.nullable(),
  }),
  /** For an activity: who confirmed it, from which published report. */
  confirmed: z
    .object({
      by: PersonRefSchema,
      at: TimestampSchema,
      report: ReportRefSchema,
      note: z.string().nullable(),
    })
    .nullable(),
  cancelled: z.object({ by: PersonRefSchema, at: TimestampSchema, reason: z.string() }).nullable(),
  createdBy: PersonRefSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type Milestone = z.infer<typeof MilestoneSchema>;
