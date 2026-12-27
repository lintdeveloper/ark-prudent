import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  IconPlus,
  IdChip,
  ListPanel,
  Notice,
  PageHeading,
  RecordHeader,
  SelectField,
  StatusPill,
  TextAreaField,
  TextField,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import type { ReactNode } from 'react';
import { can, workedOn } from '../auth/permissions.js';
import { CopyButton, PageCrumb } from '../client/index.js';
import { today } from '../lib/today.js';
import type { ReportStatus as ReportStatusValue, ReportView } from '../data/types.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { formatDate, one, type SearchParams } from '../views/format.js';
import { ReportList } from '../views/lists.js';
import { ActionMessages, TextLink } from '../views/primitives.js';
import { type DraftEditing, ReportBody, ReviewTrail } from '../views/report.js';
import { ReportStatusPill } from '../views/status.js';
import { Pager, paginate } from '../views/paging.js';
import type { IdParams, PortalActions } from './shared.js';
import { Filters, ListCount } from './shared.js';

export const REPORT_FILTERS: { value?: ReportStatusValue; label: string }[] = [
  { label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'Awaiting verification' },
  { value: 'published', label: 'Published' },
];

export async function ReportsScreen({
  portal,
  searchParams,
}: {
  portal: PortalId;
  searchParams: SearchParams;
}) {
  const q = await searchParams;
  const { data, viewer } = await requireMember(portal);
  const all = await data.reports();
  const status = REPORT_FILTERS.find((t) => t.value === one(q.status))?.value;
  const items = status ? all.filter((r) => r.status === status) : all;
  const paged = paginate(items, one(q.page));
  return (
    <>
      <PageHeading title="Monitoring reports" />
      <ActionMessages searchParams={searchParams} />
      <ListPanel
        label="Monitoring reports"
        toolbar={
          <>
            {portal === 'admin' ? (
              <Filters
                base="/reports"
                current={status}
                items={REPORT_FILTERS.map((t) => ({
                  ...t,
                  count: t.value ? all.filter((r) => r.status === t.value).length : all.length,
                }))}
              />
            ) : (
              <ListCount n={items.length} word="report" />
            )}
            {portal === 'admin' && can(viewer, 'draftReport') ? (
              <ButtonLink href="/reports/new" size="sm" className="ml-auto">
                <IconPlus size={16} />
                New report
              </ButtonLink>
            ) : null}
          </>
        }
      >
        <ReportList items={paged.items} />
        <Pager base="/reports" query={{ status }} paged={paged} />
      </ListPanel>
    </>
  );
}

export async function ReportScreen({
  portal,
  params,
  searchParams,
  actions = {},
}: {
  portal: PortalId;
  params: IdParams;
  searchParams: SearchParams;
  actions?: PortalActions;
}) {
  const { id } = await params;
  const { data, viewer } = await requireMember(portal);
  const report = await data.report(id);
  if (!report) notFound();
  const admin = portal === 'admin';
  const back = `/reports/${id}`;
  const workedOnIt = workedOn(report, viewer);

  let decision: ReactNode = null;
  if (admin && report.status === 'draft' && can(viewer, 'submitReport') && actions.submitReport) {
    decision = (
      <Card title="Ready to submit?">
        <div className="flex flex-col gap-4">
          <p className="text-body-sm-normal text-surface-subtle">
            Submitting locks the report until a verifier publishes it or sends it back.
          </p>
          {can(viewer, 'editReport') ? (
            <ButtonLink href={`/reports/${report.id}/edit`} variant="secondary" className="w-full">
              Edit details
            </ButtonLink>
          ) : null}
          <form action={actions.submitReport}>
            <input type="hidden" name="id" value={report.id} />
            <input type="hidden" name="back" value={back} />
            <Button type="submit" fullWidth>
              Submit for verification
            </Button>
          </form>
        </div>
      </Card>
    );
  } else if (admin && report.status === 'submitted') {
    if (!can(viewer, 'publishReport')) {
      decision = (
        <Card title="With the verifier">
          <p className="text-body-sm-normal text-surface-subtle">
            A verifier will publish it or send it back with remarks.
          </p>
        </Card>
      );
    } else if (workedOnIt) {
      decision = (
        <Notice tone="warning" title="Someone else has to verify this">
          You worked on this report, so the four-eyes rule needs a verifier who did not.
        </Notice>
      );
    } else if (actions.publishReport && actions.returnReport) {
      decision = (
        <Card title="Your verification">
          <div className="flex flex-col gap-5">
            <form action={actions.publishReport} className="flex flex-col gap-3">
              <input type="hidden" name="id" value={report.id} />
              <input type="hidden" name="back" value={back} />
              <SelectField
                label="Outcome"
                name="issuesFound"
                defaultValue="no"
                options={[
                  { value: 'no', label: 'No issues found' },
                  { value: 'yes', label: 'Issues found' },
                ]}
              />
              <Button type="submit" fullWidth>
                Publish
              </Button>
              <p className="text-label-xs-normal text-surface-subtle">
                The investor and investee see it as soon as it is published.
              </p>
            </form>
            <details className="border-t border-surface-faint pt-4">
              <summary className="cursor-pointer list-none text-label-sm-medium text-surface-subtle hover:text-surface-bold">
                Send back to the author instead
              </summary>
              <form action={actions.returnReport} className="mt-3 flex flex-col gap-3">
                <input type="hidden" name="id" value={report.id} />
                <input type="hidden" name="back" value={back} />
                <TextAreaField label="What needs to change" name="remarks" rows={3} />
                <Button type="submit" variant="secondary" className="w-full">
                  Return to author
                </Button>
              </form>
            </details>
          </div>
        </Card>
      );
    }
  } else if (
    admin &&
    report.status === 'published' &&
    !report.supersededBy &&
    can(viewer, 'amendReport') &&
    actions.amendReport
  ) {
    decision = (
      <Card title="Need to correct it?">
        <div className="flex flex-col gap-4">
          <p className="text-body-sm-normal text-surface-subtle">
            A published report never changes. A correction is a new revision that replaces this one once a
            verifier publishes it.
          </p>
          <ButtonLink href={`/reports/${report.id}/amend`} variant="secondary" className="w-full">
            Issue a correction
          </ButtonLink>
        </div>
      </Card>
    );
  }

  const editing: DraftEditing | undefined =
    admin && report.status === 'draft'
      ? {
          ...(can(viewer, 'editReport') && actions.addFinding ? { addFinding: actions.addFinding } : {}),
          ...(can(viewer, 'editReport') && actions.removeFinding
            ? { removeFinding: actions.removeFinding }
            : {}),
          ...(can(viewer, 'attachEvidence') && actions.attachEvidence
            ? { attachEvidence: actions.attachEvidence }
            : {}),
        }
      : undefined;

  return (
    <>
      <PageCrumb label={report.reference} />
      <RecordHeader
        chips={
          <>
            <IdChip
              label="Report"
              value={report.reference}
              action={<CopyButton value={report.reference} label="Copy report reference" />}
            />
            {report.revision > 1 ? (
              <StatusPill tone="neutral">{`Revision ${report.revision}`}</StatusPill>
            ) : null}
            <ReportStatusPill status={report.status} />
            {report.issuesFound === true ? <StatusPill tone="warning">Issues found</StatusPill> : null}
          </>
        }
        title={`${report.transaction.investee}, ${report.transaction.commodity.toLowerCase()}`}
        meta={
          <>
            {report.siteLocation} · visited {formatDate(report.visitDates[report.visitDates.length - 1])} by{' '}
            {report.author} ·{' '}
            <TextLink href={`/transactions/${report.transaction.id}`}>
              {report.transaction.reference}
            </TextLink>
          </>
        }
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          {report.returnRemarks && report.status === 'draft' && admin ? (
            <Notice tone="warning" title="Returned by the verifier">
              {report.returnRemarks}
            </Notice>
          ) : null}
          {report.supersededBy ? (
            <Notice tone="info" title="A correction replaced this report">
              Read the current version,{' '}
              <TextLink href={`/reports/${report.supersededBy.id}`}>
                {`${report.supersededBy.reference} revision ${report.supersededBy.revision}`}
              </TextLink>
              .
            </Notice>
          ) : null}
          {report.supersedes ? (
            <Notice tone="info" title={`Corrects revision ${report.supersedes.revision}`}>
              {report.amendmentReason}{' '}
              <TextLink href={`/reports/${report.supersedes.id}`}>See the revision it replaces</TextLink>
            </Notice>
          ) : null}
          <ReportBody report={report} {...(editing ? { editing } : {})} />
        </div>
        <aside className="flex flex-col gap-6 lg:sticky lg:top-6">
          {decision}
          <Card title="History">
            <ReviewTrail report={report} full={admin} />
          </Card>
        </aside>
      </div>
    </>
  );
}

export async function NewReportScreen({
  searchParams,
  actions,
}: {
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const q = await searchParams;
  const { data, viewer } = await requireMember('admin');
  const txs = (await data.transactions()).filter((t) => t.status === 'active');
  const chosen = one(q.transactionId);
  const heading = (
    <>
      <PageCrumb label="New report" />
      <PageHeading
        title="New monitoring report"
        description="A draft is seen by Prudent only, until a verifier who did not work on it publishes it."
      />
    </>
  );
  if (!can(viewer, 'draftReport'))
    return (
      <>
        {heading}
        <Card>
          <EmptyState
            title="Verifiers don’t draft reports"
            description="An analyst or administrator drafts it; a verifier who did not work on it publishes it."
          />
        </Card>
      </>
    );
  return (
    <>
      {heading}
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <form action={actions.createReport} className="flex flex-col gap-5">
            <input
              type="hidden"
              name="back"
              value={`/reports/new${chosen ? `?transactionId=${chosen}` : ''}`}
            />
            <SelectField
              label="Transaction"
              name="transactionId"
              defaultValue={chosen}
              required
              placeholder="Choose a transaction"
              options={txs.map((t) => ({
                value: t.id,
                label: `${t.reference} · ${t.investee.name}, ${t.commodity.toLowerCase()}`,
              }))}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <TextField label="Site visit" name="visitDate" type="date" defaultValue={today()} required />
              <TextField label="Site" name="siteLocation" required />
              <TextField
                label="Verified procurement (t)"
                name="verifiedVolume"
                type="number"
                step="0.001"
                min="0"
                required
              />
            </div>
            <TextAreaField label="What you found" name="summary" rows={6} required />
            <div>
              <Button type="submit">Save draft</Button>
            </div>
          </form>
        </Card>
        <aside className="flex flex-col gap-3 text-body-sm-normal text-surface-subtle">
          <p className="text-label-sm-semibold text-surface-bold">What happens next</p>
          <ol className="flex list-decimal flex-col gap-2 pl-4">
            <li>The draft is visible to Prudent only.</li>
            <li>Attach evidence, then submit it for verification.</li>
            <li>A verifier who did not work on it publishes it, or sends it back.</li>
          </ol>
        </aside>
      </div>
    </>
  );
}

/** The content fields of a report, shared by editing a draft and correcting a published report. */
function ReportContentFields({ report }: { report: ReportView }) {
  // The dates already recorded, then blanks so another visit can be added without JavaScript.
  const dates = [...report.visitDates, '', ''].slice(0, Math.max(report.visitDates.length + 1, 3));
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label="Period from"
          name="periodStart"
          type="date"
          defaultValue={report.period.from}
          required
        />
        <TextField
          label="Period to"
          name="periodEnd"
          type="date"
          defaultValue={report.period.to}
          required
          data-min-from="periodStart"
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-label-sm-medium text-surface-bold">Site visits</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {dates.map((d, i) => (
            <TextField
              key={i}
              id={`field-visitDate-${i}`}
              label={`Visit ${i + 1}`}
              name="visitDate"
              type="date"
              defaultValue={d}
              required={i === 0}
            />
          ))}
        </div>
        <p className="text-label-xs-normal text-surface-subtle">
          Every visit falls within the period. Leave a blank unused.
        </p>
      </fieldset>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          label="Site"
          name="siteLocation"
          defaultValue={report.siteLocation}
          required
          maxLength={200}
        />
        <TextField
          label={`Verified procurement (${report.unit})`}
          name="verifiedVolume"
          inputMode="decimal"
          defaultValue={report.verifiedVolume === null ? '' : String(report.verifiedVolume)}
          hint="Leave blank if the visit did not measure it."
        />
      </div>
      <TextAreaField
        label="What you found"
        name="summary"
        rows={6}
        defaultValue={report.summary}
        required
        maxLength={5000}
      />
    </>
  );
}

/** A refusal page for the screens below: the report is not in a state this page can act on. */
function NotHere({ title, description, back }: { title: string; description: string; back: string }) {
  return (
    <Card>
      <EmptyState
        title={title}
        description={description}
        action={
          <ButtonLink href={back} variant="secondary" size="sm">
            Back to the report
          </ButtonLink>
        }
      />
    </Card>
  );
}

/** Editing a draft's content. Findings and evidence are edited on the report page itself. */
export async function EditReportScreen({
  params,
  searchParams,
  actions,
}: {
  params: IdParams;
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const { id } = await params;
  const { data, viewer } = await requireMember('admin');
  const report = await data.report(id);
  if (!report) notFound();
  const heading = (
    <>
      <PageCrumb label={`Edit ${report.reference}`} />
      <PageHeading
        title={`Edit ${report.reference}`}
        description={`${report.transaction.investee}, ${report.transaction.commodity.toLowerCase()} · ${report.transaction.reference}`}
      />
    </>
  );
  if (report.status !== 'draft' || !can(viewer, 'editReport') || !actions.updateReport)
    return (
      <>
        {heading}
        <NotHere
          title={report.status === 'draft' ? 'Your role cannot edit reports' : 'Only a draft can be edited'}
          description={
            report.status === 'draft'
              ? 'An analyst or administrator edits a draft.'
              : 'A submitted report is with the verifier; a published one is corrected with a new revision.'
          }
          back={`/reports/${id}`}
        />
      </>
    );
  return (
    <>
      {heading}
      <ActionMessages searchParams={searchParams} />
      <Card>
        <form action={actions.updateReport} className="flex flex-col gap-5">
          <input type="hidden" name="id" value={report.id} />
          <input type="hidden" name="expectedUpdatedAt" value={report.version} />
          <input type="hidden" name="back" value={`/reports/${id}/edit`} />
          <ReportContentFields report={report} />
          <div className="flex gap-3">
            <Button type="submit">Save draft</Button>
            <ButtonLink href={`/reports/${id}`} variant="secondary">
              Cancel
            </ButtonLink>
          </div>
        </form>
      </Card>
    </>
  );
}

/** Correcting a published report: a new draft revision that replaces it once published. */
export async function AmendReportScreen({
  params,
  searchParams,
  actions,
}: {
  params: IdParams;
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const { id } = await params;
  const { data, viewer } = await requireMember('admin');
  const report = await data.report(id);
  if (!report) notFound();
  const heading = (
    <>
      <PageCrumb label={`Correct ${report.reference}`} />
      <PageHeading
        title={`Correct ${report.reference}`}
        description={`${report.transaction.investee}, ${report.transaction.commodity.toLowerCase()} · revision ${report.revision} stays published until a verifier publishes the correction.`}
      />
    </>
  );
  if (
    report.status !== 'published' ||
    report.supersededBy ||
    !can(viewer, 'amendReport') ||
    !actions.amendReport
  )
    return (
      <>
        {heading}
        <NotHere
          title={
            report.supersededBy
              ? 'This report has already been corrected'
              : report.status !== 'published'
                ? 'Only a published report can be corrected'
                : 'Your role cannot correct reports'
          }
          description={
            report.supersededBy
              ? `Read ${report.supersededBy.reference} revision ${report.supersededBy.revision} instead.`
              : 'A draft is edited directly. An analyst or administrator issues a correction.'
          }
          back={`/reports/${id}`}
        />
      </>
    );
  return (
    <>
      {heading}
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <form action={actions.amendReport} className="flex flex-col gap-5">
            <input type="hidden" name="supersedesReportId" value={report.id} />
            <input type="hidden" name="back" value={`/reports/${id}/amend`} />
            <TextAreaField
              label="Why it is being corrected"
              name="amendmentReason"
              rows={3}
              required
              maxLength={1000}
              hint="The investor and investee read this with the correction."
            />
            <ReportContentFields report={report} />
            <div className="flex gap-3">
              <Button type="submit">Start the correction</Button>
              <ButtonLink href={`/reports/${id}`} variant="secondary">
                Cancel
              </ButtonLink>
            </div>
          </form>
        </Card>
        <aside className="flex flex-col gap-3 text-body-sm-normal text-surface-subtle">
          <p className="text-label-sm-semibold text-surface-bold">What happens next</p>
          <ol className="flex list-decimal flex-col gap-2 pl-4">
            <li>
              The correction starts as a draft with this report’s findings. Prudent sees it; nobody else does
              yet.
            </li>
            <li>Attach the evidence again: each revision carries its own.</li>
            <li>
              A verifier who did not work on it publishes it, and it replaces revision {report.revision}.
            </li>
          </ol>
        </aside>
      </div>
    </>
  );
}

// ── alerts ───────────────────────────────────────────────────────────────────────────────────────
