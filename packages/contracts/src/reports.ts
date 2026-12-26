import { z } from 'zod';
import { DecimalSchema, IsoDateSchema, PersonRefSchema, TimestampSchema } from './primitives';
import { text } from './internal';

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
    /**
     * Optional precondition: the `updatedAt` of the report as the caller last read it. When the
     * report has changed since, the update is refused `report_changed` (409) and nothing is written,
     * so two people editing one draft cannot silently overwrite each other (read, change, write).
     */
    expectedUpdatedAt: z.iso.datetime({ offset: true }).max(40).optional(),
  })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== 'expectedUpdatedAt'), { message: 'nothing to change' });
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
  /**
   * Everyone who prepared this revision: drafted it, edited it, attached evidence or submitted it,
   * in the order they first did. None of them may publish it (maker-checker, ADR-026), so a portal
   * reads this to offer "Publish" only to someone who can. Prudent's internal working: empty for
   * anyone else. Unlike `returns`, which a database policy hides, this is withheld by the read query:
   * the column sits on report rows investors and investees may read, so every read path must omit it.
   */
  contributors: z.array(PersonRefSchema),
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

/** `?status=&transactionId=` on GET /v1/reports, the book-wide list (ADR-032). */
export const ReportListQuerySchema = z
  .object({ status: z.enum(REPORT_STATUSES).optional(), transactionId: z.uuid().optional() })
  .strict();
export type ReportListQuery = z.infer<typeof ReportListQuerySchema>;
