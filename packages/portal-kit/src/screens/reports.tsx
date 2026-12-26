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
import { DEMO_TODAY } from '../lib/today.js';
import type { ReportStatus as ReportStatusValue } from '../data/types.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { formatDate, one, type SearchParams } from '../views/format.js';
import { ReportList } from '../views/lists.js';
import { ActionMessages, TextLink } from '../views/primitives.js';
import { ReportBody, ReviewTrail } from '../views/report.js';
import { ReportStatusPill } from '../views/status.js';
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
        <ReportList items={items} />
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
                <Button type="submit" variant="secondary" fullWidth>
                  Return to author
                </Button>
              </form>
            </details>
          </div>
        </Card>
      );
    }
  }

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
            Site visit {formatDate(report.visitDate)} by {report.author} ·{' '}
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
          <ReportBody report={report} />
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
              <TextField label="Site visit" name="visitDate" type="date" defaultValue={DEMO_TODAY} required />
              <TextField
                label="Procured to date (t)"
                name="procuredVolume"
                type="number"
                step="0.001"
                min="0"
                required
              />
              <TextField
                label="Stock on hand (t)"
                name="stockOnHand"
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

// ── alerts ───────────────────────────────────────────────────────────────────────────────────────
