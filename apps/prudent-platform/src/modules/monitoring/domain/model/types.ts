import type {
  EVIDENCE_CONTENT_TYPES,
  EVIDENCE_KINDS,
  Finding,
  ReportStatus,
  VALUE_SOURCES,
} from '@ark-prudent/contracts';

export type { Finding, ReportStatus };
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];
export type EvidenceContentType = (typeof EVIDENCE_CONTENT_TYPES)[number];
export type ValueSource = (typeof VALUE_SOURCES)[number];

/** What an operator writes in a report. Everything else is provenance and lifecycle. */
export interface ReportContent {
  periodStart: string;
  periodEnd: string;
  visitDates: string[];
  siteLocation: string;
  summary: string;
  verifiedVolume: string | null;
  findings: Finding[];
}
