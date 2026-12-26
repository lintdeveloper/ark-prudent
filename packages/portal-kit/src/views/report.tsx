import { Card, cx, EmptyState, SummaryList } from '@ark-prudent/ui';
import type { ReportView } from '../data/types.js';
import { formatDate, shortDate } from './format.js';

/** A report's own page body: the facts, what was found, and the evidence. */
export function ReportBody({ report }: { report: ReportView }) {
  return (
    <>
      <Card title="Findings">
        <div className="flex flex-col gap-5">
          <p className="max-w-prose text-body-base-normal text-surface-bold">{report.summary}</p>
          <SummaryList
            columns={3}
            items={[
              {
                label: 'Verified procurement',
                value: report.verifiedVolume === null ? 'Not measured' : `${report.verifiedVolume} t`,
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
          <EmptyState title="No evidence attached" />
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
                      {(e.sizeBytes / 1_048_576).toFixed(1)} MB · {e.addedBy}, {shortDate(e.addedOn)}
                    </span>
                  </span>
                </span>
                <span
                  className="shrink-0 text-label-sm-medium text-surface-subtle"
                  title="Sample data: no file is stored"
                >
                  Download
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** Who did what to a report, in order. Prudent sees the whole trail; others see who published it. */
export function ReviewTrail({ report, full }: { report: ReportView; full: boolean }) {
  const steps: { label: string; who?: string | null; on?: string | null; done: boolean }[] = full
    ? [
        { label: 'Drafted', who: report.author, on: report.draftedOn, done: true },
        { label: 'Submitted for verification', on: report.submittedOn, done: Boolean(report.submittedOn) },
        {
          label: 'Published',
          who: report.publishedBy,
          on: report.publishedOn,
          done: Boolean(report.publishedOn),
        },
      ]
    : [{ label: 'Verified and published', who: report.publishedBy, on: report.publishedOn, done: true }];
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
