import { z } from 'zod';
import { PageQuerySchema } from './envelope';

const Timestamp = z.iso.datetime({ offset: true });

/** What a party is shown of a transaction's history (the database's audit read policy agrees). */
export const PARTY_ACTIVITY_TYPES = [
  'transaction.created',
  'transaction.amended',
  'transaction.closed',
  'access_grant.ended',
  'repayment.recorded',
  'repayment.reversed',
  'milestone.set',
  'milestone.revised',
  'milestone.achieved',
  'milestone.cancelled',
  'monitoring_report.published',
  'monitoring_report.superseded',
  'alert.raised',
  'alert.observed',
  'alert.acknowledged',
  'alert.cleared',
  'alert.reopened',
  'alert.resolved',
  'recommendation.recorded',
  'recommendation.answered',
  'recommendation.closed',
] as const;

/** One entry in a transaction's activity history, oldest first (ADR-032). */
export const ActivityEntrySchema = z.object({
  /** Position in the tenant's audit trail: entries are ordered by it. */
  seq: z.string(),
  id: z.uuid(),
  type: z.string(),
  at: Timestamp,
  /** Who did it; null for what the system did (an alert raised by a published report). */
  by: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** The entry's facts as recorded, without the actor and transaction already given. */
  details: z.record(z.string(), z.unknown()),
});
export type ActivityEntry = z.infer<typeof ActivityEntrySchema>;

/** One record of the tenant's audit trail, for Prudent's administrators. */
export const AuditEntrySchema = z.object({
  seq: z.string(),
  id: z.uuid(),
  type: z.string(),
  at: Timestamp,
  payload: z.record(z.string(), z.unknown()),
  prevHash: z.string(),
  hash: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

/** `?cursor=<seq>&perPage=&type=` on GET /v1/audit: entries after `cursor`, oldest first. */
export const AuditListQuerySchema = PageQuerySchema.extend({
  cursor: z
    .string()
    // At most 18 digits: always within PostgreSQL's bigint, so an oversized cursor is a 400, not a 500.
    .regex(/^[0-9]{1,18}$/, 'a sequence number')
    .optional(),
  type: z.string().min(1).max(120).optional(),
}).strict();

/**
 * How far the chain is sealed (ADR-039): signed checkpoints made by the worker with a key the
 * database never holds. `configured: false` means this API has no public key to check seals with,
 * so `sealedThrough` is not claimed.
 */
export const AuditSealingSchema = z.object({
  configured: z.boolean(),
  seals: z.number().int(),
  sealedThrough: z.string().nullable(),
  sealedAt: z.string().nullable(),
  /** Entries newer than the last verified seal: written since the last sealing run. */
  unsealed: z.number().int(),
});
export type AuditSealing = z.infer<typeof AuditSealingSchema>;

export const AuditVerificationSchema = z.union([
  z.object({ intact: z.literal(true), length: z.number().int(), sealing: AuditSealingSchema }),
  z.object({ intact: z.literal(false), brokenAt: z.string(), reason: z.string() }),
]);
export type AuditVerification = z.infer<typeof AuditVerificationSchema>;
