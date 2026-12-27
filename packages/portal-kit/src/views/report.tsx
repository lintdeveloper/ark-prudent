import {
  Button,
  Card,
  cx,
  EmptyState,
  SelectField,
  StatusPill,
  SummaryList,
  TextAreaField,
  TextField,
  type Tone,
} from '@ark-prudent/ui';
import type { FindingSeverity, FindingView, ReportView } from '../data/types.js';
import { formatBytes, formatDate, shortDate } from './format.js';

type FormAction = (form: FormData) => Promise<void>;

/** The actions that change a draft's findings and evidence; absent when the viewer may not. */
export type DraftEditing = {
  addFinding?: FormAction;
  removeFinding?: FormAction;
  attachEvidence?: FormAction;
};

const SEVERITY_TONE: Record<FindingSeverity, Tone> = { low: 'neutral', medium: 'warning', high: 'negative' };
const CATEGORY_LABEL: Record<FindingView['category'], string> = {
  procurement: 'Procurement',
  storage: 'Storage',
  logistics: 'Logistics',
  sales: 'Sales',
  compliance: 'Compliance',
  other: 'Other',
};
const KIND_LABEL = { document: 'Document', photo: 'Photo', inspection_report: 'Inspection report' } as const;

/** The finding's fields as hidden inputs, so a removal names exactly the finding the page showed. */
function FindingFields({ finding, prefix }: { finding: FindingView; prefix: string }) {
  return (
    <>
      {Object.entries(finding).map(([k, v]) => (
        <input key={k} type="hidden" name={`${prefix}${k}`} value={v ?? ''} />
      ))}
    </>
  );
}

/** A report's own page body: the facts, what was found, and the evidence. */
export function ReportBody({ report, editing }: { report: ReportView; editing?: DraftEditing }) {
  const draft = report.status === 'draft';
  const back = `/reports/${report.id}`;
  return (
    <>
      <Card title="Summary">
        <div className="flex flex-col gap-5">
          <p className="max-w-prose text-body-base-normal text-surface-bold">{report.summary}</p>
          <SummaryList
            columns={3}
            items={[
              {
                label: 'Verified procurement',
                value:
                  report.verifiedVolume === null ? 'Not measured' : `${report.verifiedVolume} ${report.unit}`,
              },
              { label: 'Site', value: report.siteLocation },
              {
                label: report.visitDates.length === 1 ? 'Visit' : 'Visits',
                value: report.visitDates.map(shortDate).join(', '),
              },
              {
                label: 'Period',
                value: `${shortDate(report.period.from)} – ${formatDate(report.period.to)}`,
              },
            ]}
          />
        </div>
      </Card>
      <Findings report={report} {...(editing ? { editing } : {})} />
      <Card
        title="Evidence"
        padded={false}
        actions={
          <span className="text-label-xs-normal text-surface-subtle">
            {report.evidence.length} file{report.evidence.length === 1 ? '' : 's'}
          </span>
        }
      >
        {report.evidence.length === 0 ? (
          <EmptyState
            title="No evidence attached"
            description={
              draft && editing?.attachEvidence ? 'Attach the visit’s photos and documents below.' : undefined
            }
          />
        ) : (
          <ul className="flex flex-col divide-y divide-surface-faint">
            {report.evidence.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-4 px-5 py-3">
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden
                    className="flex h-9 w-8 shrink-0 items-center justify-center rounded border border-surface-subtle text-[0.625rem] font-semibold text-surface-subtle"
                  >
                    {e.type.split('/')[1]?.toUpperCase().slice(0, 4)}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-label-base-medium text-surface-bold">{e.name}</span>
                    <span className="text-label-xs-normal text-surface-subtle">
                      {KIND_LABEL[e.kind]} · {formatBytes(e.sizeBytes)} · {e.addedBy}, {shortDate(e.addedOn)}
                    </span>
                  </span>
                </span>
                <a
                  href={`/reports/${report.id}/evidence/${e.id}`}
                  download={e.name}
                  className="shrink-0 text-label-sm-medium text-brand-bold hover:underline"
                >
                  Download
                </a>
              </li>
            ))}
          </ul>
        )}
        {draft && editing?.attachEvidence ? (
          <form
            action={editing.attachEvidence}
            className="flex flex-col gap-3 border-t border-surface-faint px-5 py-4 sm:flex-row sm:items-end"
          >
            <input type="hidden" name="id" value={report.id} />
            <input type="hidden" name="back" value={back} />
            <label className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-label-sm-medium text-surface-bold">File</span>
              <input
                type="file"
                name="file"
                required
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="text-body-sm-normal text-surface-subtle file:mr-3 file:rounded-lg file:border file:border-input-subtle file:bg-input-flat file:px-3 file:py-1.5 file:text-label-sm-medium file:text-surface-bold"
              />
              <span className="text-label-xs-normal text-surface-subtle">
                PDF, JPEG, PNG or WEBP, up to 10 MB.
              </span>
            </label>
            <SelectField
              label="Kind"
              name="kind"
              defaultValue="photo"
              className="sm:w-48"
              options={[
                { value: 'photo', label: 'Photo' },
                { value: 'document', label: 'Document' },
                { value: 'inspection_report', label: 'Inspection report' },
              ]}
            />
            <Button type="submit" variant="secondary">
              Attach
            </Button>
          </form>
        ) : null}
      </Card>
    </>
  );
}

/** What the visit found, one structured observation at a time; editable while the report is a draft. */
function Findings({ report, editing }: { report: ReportView; editing?: DraftEditing }) {
  const draft = report.status === 'draft';
  const back = `/reports/${report.id}`;
  return (
    <Card
      title="Findings"
      padded={false}
      actions={
        <span className="text-label-xs-normal text-surface-subtle">
          {report.findings.length} finding{report.findings.length === 1 ? '' : 's'}
        </span>
      }
    >
      {report.findings.length === 0 ? (
        <EmptyState
          title="No findings recorded"
          description={draft ? undefined : 'The visit found nothing to record beyond the summary.'}
        />
      ) : (
        <ul className="flex flex-col divide-y divide-surface-faint">
          {report.findings.map((f, i) => (
            <li key={`${i}-${f.note}`} className="flex flex-col gap-2 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill
                  tone={SEVERITY_TONE[f.severity]}
                >{`${f.severity[0]!.toUpperCase()}${f.severity.slice(1)}`}</StatusPill>
                <span className="text-label-sm-medium text-surface-subtle">{CATEGORY_LABEL[f.category]}</span>
                {draft && editing?.removeFinding ? (
                  <form action={editing.removeFinding} className="ml-auto">
                    <input type="hidden" name="id" value={report.id} />
                    <input type="hidden" name="back" value={back} />
                    <input type="hidden" name="index" value={i} />
                    <FindingFields finding={f} prefix="expected." />
                    <button
                      type="submit"
                      className="text-label-sm-medium text-surface-subtle hover:text-negative-bold"
                      aria-label={`Remove finding ${i + 1}`}
                    >
                      Remove
                    </button>
                  </form>
                ) : null}
              </div>
              <p className="max-w-prose text-body-base-normal text-surface-bold">{f.note}</p>
              {f.declaredQuantity !== null || f.verifiedQuantity !== null || f.condition ? (
                <dl className="flex flex-wrap gap-x-6 gap-y-1 text-label-sm-normal text-surface-subtle">
                  {f.declaredQuantity !== null ? (
                    <div className="flex gap-1">
                      <dt>Declared</dt>
                      <dd className="text-surface-bold">{`${f.declaredQuantity} ${f.unit ?? ''}`}</dd>
                    </div>
                  ) : null}
                  {f.verifiedQuantity !== null ? (
                    <div className="flex gap-1">
                      <dt>Counted</dt>
                      <dd className="text-surface-bold">{`${f.verifiedQuantity} ${f.unit ?? ''}`}</dd>
                    </div>
                  ) : null}
                  {f.condition ? (
                    <div className="flex gap-1">
                      <dt>Condition</dt>
                      <dd className="text-surface-bold">{f.condition}</dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {draft && editing?.addFinding ? (
        <details className="border-t border-surface-faint px-5 py-4" open={report.findings.length === 0}>
          <summary className="cursor-pointer list-none text-label-sm-medium text-brand-bold">
            Add a finding
          </summary>
          <form action={editing.addFinding} className="mt-4 flex flex-col gap-4">
            <input type="hidden" name="id" value={report.id} />
            <input type="hidden" name="back" value={back} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SelectField
                label="Category"
                name="finding.category"
                required
                placeholder="Choose"
                options={Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))}
              />
              <SelectField
                label="Severity"
                name="finding.severity"
                required
                defaultValue="low"
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                ]}
              />
            </div>
            <TextAreaField label="What was found" name="finding.note" rows={3} required maxLength={2000} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <TextField
                label="Declared"
                name="finding.declaredQuantity"
                inputMode="decimal"
                hint="Optional"
              />
              <TextField
                label="Counted"
                name="finding.verifiedQuantity"
                inputMode="decimal"
                hint="Optional"
              />
              <TextField
                label="Unit"
                name="finding.unit"
                defaultValue={report.unit}
                maxLength={20}
                hint="Needed with a quantity"
              />
            </div>
            <TextField
              label="Condition"
              name="finding.condition"
              maxLength={500}
              hint="Quality, grade or storage condition. Optional"
            />
            <div>
              <Button type="submit" variant="secondary">
                Add finding
              </Button>
            </div>
          </form>
        </details>
      ) : null}
    </Card>
  );
}

/**
 * Who did what to a report, and when (assessment A8): who drafted it, who verified and published
 * it, and, for a correction, that it corrects an earlier revision and when a later one replaced it.
 * Prudent also sees when it was submitted for verification.
 */
export function ReviewTrail({ report, full }: { report: ReportView; full: boolean }) {
  const drafted = report.supersedes
    ? `Correction of revision ${report.supersedes.revision} drafted`
    : 'Drafted';
  const steps: { label: string; who?: string | null; on?: string | null; done: boolean }[] = [
    { label: drafted, who: report.author, on: report.draftedOn, done: true },
    ...(full
      ? [{ label: 'Submitted for verification', on: report.submittedOn, done: Boolean(report.submittedOn) }]
      : []),
    {
      label: full ? 'Published' : 'Verified and published',
      who: report.publishedBy,
      on: report.publishedOn,
      done: Boolean(report.publishedOn),
    },
    ...(report.supersededBy
      ? [
          {
            label: `Replaced by revision ${report.supersededBy.revision}`,
            on: report.supersededOn,
            done: true,
          },
        ]
      : []),
  ];
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((s) => (
        <li key={s.label} className="flex gap-3">
          <span
            aria-hidden
            className={cx(
              'mt-1.5 size-2 shrink-0 rounded-full',
              s.done ? 'bg-brand-bold' : 'border border-surface-muted',
            )}
          />
          <span className="flex flex-col">
            <span
              className={cx('text-label-sm-medium', s.done ? 'text-surface-bold' : 'text-surface-subtle')}
            >
              {s.label}
            </span>
            {s.done ? (
              <span className="text-label-xs-normal text-surface-subtle">
                {[s.who, s.on ? formatDate(s.on) : null].filter(Boolean).join(', ')}
              </span>
            ) : null}
          </span>
        </li>
      ))}
      {full && report.contributors.length > 0 ? (
        <li className="border-t border-surface-faint pt-3 text-label-xs-normal text-surface-subtle">
          Worked on by {report.contributors.map((c) => c.name).join(', ')}
        </li>
      ) : null}
      {!full ? (
        <li className="text-label-xs-normal text-surface-subtle">
          A published report never changes. A correction is issued as a new revision.
        </li>
      ) : null}
    </ol>
  );
}
