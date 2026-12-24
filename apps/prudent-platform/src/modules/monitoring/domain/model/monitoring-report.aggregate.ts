import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { ApiException } from '../../../../infrastructure/api-exception';
import {
  EvidenceAttached,
  ReportDrafted,
  ReportEdited,
  ReportPublished,
  ReportReturned,
  ReportSubmitted,
  ReportSuperseded,
} from '../events';
import { MonitoringReportId, ReportReturnId } from '../value-objects';
import { Evidence, type EvidenceSnapshot } from './evidence.entity';
import type { ReportContent, ReportStatus } from './types';

/** A return of a submitted report to draft, with the reviewer's remarks. */
export interface ReportReturn {
  id: ReportReturnId;
  remarks: string;
  byUserId: string;
  at: Date;
}

/** The stored form of the report row (evidence and returns are stored as their own rows). */
export interface MonitoringReportSnapshot extends ReportContent {
  id: string;
  tenantId: string;
  transactionId: string;
  reference: string;
  revision: number;
  supersedesReportId: string | null;
  amendmentReason: string | null;
  status: ReportStatus;
  contributorUserIds: string[];
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
  submittedByUserId: string | null;
  submittedAt: Date | null;
  publishedByUserId: string | null;
  publishedAt: Date | null;
  issuesFound: boolean | null;
  supersededAt: Date | null;
}

type State = Omit<MonitoringReportSnapshot, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * Monitoring report aggregate: Prudent's record of one monitoring exercise on a transaction.
 *
 * Its rules, each also enforced by the database (CHECKs and the `prudent_guard_monitoring_report`
 * trigger):
 * - lifecycle: draft → submitted → (draft again when returned, with remarks) → published → superseded;
 * - only a draft can be edited or given evidence;
 * - four eyes: whoever publishes it must not have contributed to it (drafted, edited, added evidence
 *   or submitted). A rule about the PERSON, not the role (Oracle maker-checker; MHRA data integrity);
 * - publishing records a positive attestation: whether the review found issues;
 * - a published report never changes. An amendment is a new revision of the same reference that names
 *   the report it supersedes and says why (ISO/IEC 17020 §7.4.5); publishing it supersedes the old one.
 */
export class MonitoringReport extends AggregateRoot<MonitoringReportId> {
  private readonly _newEvidence: Evidence[] = [];
  private readonly _newReturns: ReportReturn[] = [];

  private constructor(
    id: MonitoringReportId,
    private state: State,
    private readonly evidence: Evidence[],
    createdAt?: Date,
    updatedAt?: Date,
  ) {
    super(id, createdAt, updatedAt);
  }

  /** Start a report on a transaction. `reference` is allocated by the repository. */
  static draft(input: {
    tenantId: string;
    transactionId: string;
    reference: string;
    content: ReportContent;
    byUserId: string;
    now: Date;
  }): MonitoringReport {
    return MonitoringReport.start({ ...input, revision: 1, supersedesReportId: null, amendmentReason: null });
  }

  /** Start the next revision of a published report. It supersedes `previous` when it is published. */
  static amend(
    previous: MonitoringReport,
    input: { content: ReportContent; reason: string; byUserId: string; now: Date },
  ): MonitoringReport {
    if (previous.state.status !== 'published')
      throw new ApiException('report_not_amendable', {
        message: `Report ${previous.state.reference} is ${previous.state.status}; only a published report can be amended.`,
        meta: { status: previous.state.status },
      });
    return MonitoringReport.start({
      tenantId: previous.state.tenantId,
      transactionId: previous.state.transactionId,
      reference: previous.state.reference,
      content: input.content,
      byUserId: input.byUserId,
      now: input.now,
      revision: previous.state.revision + 1,
      supersedesReportId: previous.id.value,
      amendmentReason: input.reason,
    });
  }

  static fromPersistence(row: MonitoringReportSnapshot, evidence: EvidenceSnapshot[] = []): MonitoringReport {
    const { id, createdAt, updatedAt, ...state } = row;
    return new MonitoringReport(
      MonitoringReportId.fromPersistence(id),
      state,
      evidence.map((e) => Evidence.fromPersistence(e)),
      createdAt,
      updatedAt,
    );
  }

  private static start(input: {
    tenantId: string;
    transactionId: string;
    reference: string;
    revision: number;
    supersedesReportId: string | null;
    amendmentReason: string | null;
    content: ReportContent;
    byUserId: string;
    now: Date;
  }): MonitoringReport {
    const report = new MonitoringReport(
      MonitoringReportId.create(),
      {
        tenantId: input.tenantId,
        transactionId: input.transactionId,
        reference: input.reference,
        revision: input.revision,
        supersedesReportId: input.supersedesReportId,
        amendmentReason: input.amendmentReason,
        status: 'draft',
        ...normalise(input.content),
        contributorUserIds: [input.byUserId],
        createdByUserId: input.byUserId,
        submittedByUserId: null,
        submittedAt: null,
        publishedByUserId: null,
        publishedAt: null,
        issuesFound: null,
        supersededAt: null,
      },
      [],
      input.now,
      input.now,
    );
    report.addDomainEvent(
      new ReportDrafted(report.id, {
        ...report.base(),
        supersedesReportId: input.supersedesReportId,
        amendmentReason: input.amendmentReason,
        byUserId: input.byUserId,
      }),
    );
    return report;
  }

  get status(): ReportStatus {
    return this.state.status;
  }

  get reference(): string {
    return this.state.reference;
  }

  get transactionId(): string {
    return this.state.transactionId;
  }

  get supersedesReportId(): string | null {
    return this.state.supersedesReportId;
  }

  edit(changes: Partial<ReportContent>, byUserId: string, now: Date): void {
    this.requireDraft('changed');
    const fields = Object.keys(changes).filter((k) => changes[k as keyof ReportContent] !== undefined);
    const content = normalise({ ...this.content(), ...stripUndefined(changes) });
    this.state = { ...this.state, ...content };
    this.contributedBy(byUserId, now);
    this.addDomainEvent(new ReportEdited(this.id, { ...this.base(), fields, byUserId }));
  }

  /** Refuses unless evidence can be attached now. Lets a caller check before storing the bytes. */
  assertAcceptsEvidence(): void {
    this.requireDraft('given evidence');
  }

  attachEvidence(
    input: Omit<EvidenceSnapshot, 'id' | 'uploadedByUserId' | 'uploadedAt'>,
    byUserId: string,
    now: Date,
  ): Evidence {
    this.assertAcceptsEvidence();
    const evidence = Evidence.attach({ ...input, uploadedByUserId: byUserId, uploadedAt: now });
    this._newEvidence.push(evidence);
    this.contributedBy(byUserId, now);
    this.addDomainEvent(
      new EvidenceAttached(this.id, {
        ...this.base(),
        evidenceId: evidence.id.value,
        kind: input.kind,
        fileName: input.fileName,
        sha256: input.sha256,
        size: input.size,
        byUserId,
      }),
    );
    return evidence;
  }

  submit(byUserId: string, now: Date): void {
    this.requireDraft('submitted');
    this.contributedBy(byUserId, now);
    this.state = { ...this.state, status: 'submitted', submittedByUserId: byUserId, submittedAt: now };
    this.addDomainEvent(new ReportSubmitted(this.id, { ...this.base(), byUserId }));
  }

  /** Send a submitted report back to its authors, saying what needs changing. */
  returnToDraft(remarks: string, byUserId: string, now: Date): void {
    this.requireSubmitted('returned');
    const trimmed = remarks.trim();
    if (!trimmed) throw invalidField('remarks', 'Say what needs changing.');
    this.state = { ...this.state, status: 'draft', submittedByUserId: null, submittedAt: null };
    this._newReturns.push({ id: ReportReturnId.create(), remarks: trimmed, byUserId, at: now });
    this.touch(now);
    this.addDomainEvent(new ReportReturned(this.id, { ...this.base(), remarks: trimmed, byUserId }));
  }

  /** Verify and publish. The publisher attests whether the review found issues. */
  publish(issuesFound: boolean, byUserId: string, now: Date): void {
    this.requireSubmitted('published');
    if (this.state.contributorUserIds.includes(byUserId))
      throw new ApiException('maker_checker_required', {
        message: 'You prepared this report, so someone else must verify and publish it.',
      });
    this.state = {
      ...this.state,
      status: 'published',
      publishedByUserId: byUserId,
      publishedAt: now,
      issuesFound,
    };
    this.touch(now);
    this.addDomainEvent(
      new ReportPublished(this.id, {
        ...this.base(),
        issuesFound,
        supersedesReportId: this.state.supersedesReportId,
        byUserId,
      }),
    );
  }

  /** Called on the previous revision when its amendment is published, in the same transaction. */
  supersede(by: MonitoringReport, byUserId: string, now: Date): void {
    if (this.state.status !== 'published' || by.supersedesReportId !== this.id.value)
      throw new Error(`report ${this.id.value} cannot be superseded by ${by.id.value}`);
    this.state = { ...this.state, status: 'superseded', supersededAt: now };
    this.touch(now);
    this.addDomainEvent(
      new ReportSuperseded(this.id, { ...this.base(), supersededByReportId: by.id.value, byUserId }),
    );
  }

  newEvidence(): readonly Evidence[] {
    return [...this._newEvidence];
  }

  newReturns(): readonly ReportReturn[] {
    return [...this._newReturns];
  }

  allEvidence(): readonly Evidence[] {
    return [...this.evidence, ...this._newEvidence];
  }

  toSnapshot(): MonitoringReportSnapshot {
    return {
      id: this.id.value,
      ...this.state,
      visitDates: [...this.state.visitDates],
      findings: this.state.findings.map((f) => ({ ...f })),
      contributorUserIds: [...this.state.contributorUserIds],
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  private content(): ReportContent {
    const { periodStart, periodEnd, visitDates, siteLocation, summary, verifiedVolume, findings } =
      this.state;
    return { periodStart, periodEnd, visitDates, siteLocation, summary, verifiedVolume, findings };
  }

  private contributedBy(userId: string, now: Date): void {
    if (!this.state.contributorUserIds.includes(userId))
      this.state = { ...this.state, contributorUserIds: [...this.state.contributorUserIds, userId] };
    this.touch(now);
  }

  private base() {
    return {
      reportId: this.id.value,
      transactionId: this.state.transactionId,
      reference: this.state.reference,
      revision: this.state.revision,
    };
  }

  private requireDraft(action: string): void {
    if (this.state.status !== 'draft')
      throw new ApiException('report_not_editable', {
        message: `This report is ${this.state.status}, so it cannot be ${action}.`,
        meta: { status: this.state.status },
      });
  }

  private requireSubmitted(action: string): void {
    if (this.state.status !== 'submitted')
      throw new ApiException('report_not_submitted', {
        message: `This report is ${this.state.status}, so it cannot be ${action}.`,
        meta: { status: this.state.status },
      });
  }
}

/** The content rules: the period runs forwards, and visit dates are sorted and unique. */
function normalise(content: ReportContent): ReportContent {
  if (content.periodEnd < content.periodStart)
    throw invalidField('periodEnd', 'The period ends before it starts.');
  return {
    ...content,
    siteLocation: content.siteLocation.trim(),
    summary: content.summary.trim(),
    verifiedVolume: content.verifiedVolume ?? null,
    visitDates: [...new Set(content.visitDates)].sort(),
    findings: content.findings.map((f) => ({ ...f })),
  };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function invalidField(field: string, message: string): ApiException {
  return new ApiException('validation_failed', {
    message: '1 field needs attention.',
    fields: [{ field, code: 'invalid_value', message }],
  });
}
