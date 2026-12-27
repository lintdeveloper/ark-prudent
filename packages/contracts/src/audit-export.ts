import { z } from 'zod';

/**
 * The audit export (ADR-042): a tenant's whole audit trail and its seals as one JSON Lines file, so
 * an auditor can recompute the chain and check the seals offline, with no database and no network.
 *
 * One JSON object per line, in this order:
 *
 * 1. a `header` (format, version, tenant, who exported it and when, how hashes and seals are made,
 *    and the public keys the exporting API was configured with, as information only);
 * 2. every `record`, in seq order from 1, carrying exactly what the record hash covers;
 * 3. every `seal`, in seq order;
 * 4. an `end` line with the counts and the chain head, so a file cut short is told apart from a
 *    trail that is short.
 *
 * The tenant id is given once, in the header. Each record hash and each seal signature covers it,
 * so a header naming another tenant breaks every record.
 */
export const AUDIT_EXPORT_FORMAT = 'ark-prudent/audit-export';
export const AUDIT_EXPORT_VERSION = 1;
/** `application/x-ndjson`: the common name for JSON Lines, so a browser saves it rather than shows it. */
export const AUDIT_EXPORT_CONTENT_TYPE = 'application/x-ndjson; charset=utf-8';

const Seq = z.string().regex(/^[1-9][0-9]{0,17}$/, 'a sequence number');
const Hash = z.string().regex(/^sha256:[0-9a-f]{64}$/, 'sha256:<64 hex>');
/** Exactly `Date.prototype.toISOString()`'s form, so the file is byte-canonical: one way to write a time. */
const Timestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'YYYY-MM-DDTHH:mm:ss.sssZ')
  .refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString() === s, 'a real UTC instant');

export const AuditExportHeaderSchema = z
  .object({
    type: z.literal('header'),
    format: z.literal(AUDIT_EXPORT_FORMAT),
    version: z.literal(AUDIT_EXPORT_VERSION),
    tenantId: z.uuid(),
    exportedAt: Timestamp,
    /** The Prudent administrator who asked for it; the export is itself the last record. */
    exportedBy: z.object({ userId: z.uuid() }).strict(),
    /** How a record's hash is made, so an auditor can reimplement it rather than trust our code. */
    hashing: z
      .object({
        algorithm: z.literal('sha256'),
        recordVersion: z.literal(1),
        canonicalization: z.string(),
        genesisHash: Hash,
      })
      .strict(),
    /** How a seal is signed (ADR-039). */
    sealing: z
      .object({
        algorithm: z.literal('ed25519'),
        messageVersion: z.literal(1),
        domain: z.string(),
      })
      .strict(),
    /**
     * The public keys the exporting API checks seals with. INFORMATION ONLY: a verifier must never
     * trust a key because the file lists it, since whoever could rewrite the file could also list a
     * key of their own. Pass the keys you trust separately.
     */
    keys: z.array(z.object({ keyId: z.string(), publicKey: z.string() }).strict()),
  })
  .strict();
export type AuditExportHeader = z.infer<typeof AuditExportHeaderSchema>;

export const AuditExportRecordSchema = z
  .object({
    type: z.literal('record'),
    seq: Seq,
    id: z.uuid(),
    eventType: z.string(),
    payload: z.record(z.string(), z.unknown()),
    recordedAt: Timestamp,
    prevHash: Hash,
    hash: Hash,
  })
  .strict();
export type AuditExportRecord = z.infer<typeof AuditExportRecordSchema>;

export const AuditExportSealSchema = z
  .object({
    type: z.literal('seal'),
    seq: Seq,
    hash: Hash,
    sealedAt: Timestamp,
    keyId: z.string(),
    signature: z.string(),
  })
  .strict();
export type AuditExportSeal = z.infer<typeof AuditExportSealSchema>;

export const AuditExportEndSchema = z
  .object({
    type: z.literal('end'),
    records: z.number().int().nonnegative(),
    seals: z.number().int().nonnegative(),
    /** The chain head at export: the export's own record. */
    head: z.object({ seq: Seq, hash: Hash }).strict(),
  })
  .strict();
export type AuditExportEnd = z.infer<typeof AuditExportEndSchema>;
