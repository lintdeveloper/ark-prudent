import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  IconPlus,
  IdChip,
  PageHeading,
  RecordHeader,
  SelectField,
  SummaryList,
  TextAreaField,
  TextField,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import { can } from '../auth/permissions.js';
import { PageCrumb } from '../client/index.js';
import type { MilestoneView } from '../data/types.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { formatDate, one, type SearchParams } from '../views/format.js';
import { dueText, MilestoneList } from '../views/lists.js';
import { ActionMessages, ProgressBar, TextLink } from '../views/primitives.js';
import { Pager, paginate } from '../views/paging.js';
import type { IdParams, PortalActions } from './shared.js';

const KIND: Record<MilestoneView['kind'], string> = {
  procurement: 'Procurement',
  repayment: 'Repayment',
  activity: 'Activity',
};

/** Not yet met or cancelled: it can be confirmed (an activity) or cancelled. */
const isOpen = (m: MilestoneView) => m.status === 'upcoming' || m.status === 'overdue';

/**
 * Still revisable: everything but a cancelled milestone and a confirmed activity, which are final.
 * A procurement or repayment milestone its data meets is never stored as achieved, and a target or
 * date set wrong must stay correctable (ADR-030, S1/session-28); the API refuses only its cancel.
 */
export const isRevisable = (m: Pick<MilestoneView, 'kind' | 'status'>) =>
  m.status !== 'cancelled' && !(m.kind === 'activity' && m.status === 'achieved');

/** Kobo as the plain naira a form field takes back ("30000000.00"). */
export function nairaInput(kobo: string): string {
  const k = BigInt(kobo);
  const frac = (k % 100n).toString().padStart(2, '0');
  // Grouped, so ₦100m is not misread as ₦10m; parseNaira reads the commas back.
  const whole = (k / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === '00' ? whole : `${whole}.${frac}`;
}

export async function MilestonesScreen({
  portal,
  searchParams,
}: {
  portal: PortalId;
  searchParams?: SearchParams;
}) {
  const q = searchParams ? await searchParams : {};
  const { data, viewer } = await requireMember(portal);
  const all = await data.milestones();
  // Paged in the order the groups read (late first), then grouped: each page shows its part of
  // each group, and a group's count is the whole group, not this page's share of it.
  const order = ['overdue', 'upcoming', 'achieved', 'cancelled'] as const;
  const paged = paginate(
    order.flatMap((s) => all.filter((m) => m.status === s)),
    one(q.page),
  );
  const groups = [
    { title: 'Late', status: 'overdue' },
    { title: 'Coming up', status: 'upcoming' },
    { title: 'Achieved', status: 'achieved' },
    { title: 'Cancelled', status: 'cancelled' },
  ]
    .map((g) => ({
      title: g.title,
      count: all.filter((m) => m.status === g.status).length,
      items: paged.items.filter((m) => m.status === g.status),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <>
      <PageHeading
        title="Milestones"
        description="Progress counts only verified facts: published reports and recorded repayments."
        actions={
          portal === 'admin' && can(viewer, 'setMilestone') ? (
            <ButtonLink href="/milestones/new" size="sm">
              <IconPlus size={16} />
              Set a milestone
            </ButtonLink>
          ) : undefined
        }
      />
      {searchParams ? <ActionMessages searchParams={searchParams} /> : null}
      {groups.length === 0 ? (
        <Card>
          <EmptyState title="No milestones" />
        </Card>
      ) : (
        groups.map((g) => (
          <Card key={g.title} title={g.title} count={g.count} padded={false}>
            <MilestoneList items={g.items} />
          </Card>
        ))
      )}
      {paged.pages > 1 ? (
        <Card padded={false}>
          <Pager base="/milestones" paged={paged} edge={false} />
        </Card>
      ) : null}
    </>
  );
}

export async function MilestoneScreen({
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
  const m = await data.milestone(id);
  if (!m) notFound();
  const back = `/milestones/${id}`;
  const operator = portal === 'admin' && can(viewer, 'changeMilestone');
  const open = isOpen(m);
  // An activity is confirmed from a published report on its transaction; nothing else can be cited.
  const citable =
    operator && open && m.kind === 'activity'
      ? await data.reports({ transactionId: m.transaction.id, status: 'published' })
      : [];
  const progressed = m.kind !== 'activity';
  return (
    <>
      <PageCrumb label={m.title} />
      <RecordHeader
        chips={
          <>
            <IdChip
              label="Transaction"
              value={
                <TextLink href={`/transactions/${m.transaction.id}`}>{m.transaction.reference}</TextLink>
              }
            />
            <IdChip label="Kind" value={KIND[m.kind]} />
          </>
        }
        title={m.title}
        meta={`${dueText(m)} · set by ${m.setBy}, ${formatDate(m.setOn)}`}
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          {progressed ? (
            <Card title="Progress">
              <div className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-body-base-medium text-surface-bold">
                    {m.progress} of {m.target}
                  </span>
                  <span className="text-label-sm-medium tabular-nums text-surface-bold">
                    {m.progressPct}%
                  </span>
                </div>
                <ProgressBar
                  pct={m.progressPct}
                  tone={m.status === 'achieved' ? 'success' : m.status === 'overdue' ? 'negative' : 'brand'}
                  label={`${m.title}: ${m.progressPct}%`}
                />
                <p className="text-body-sm-normal text-surface-subtle">
                  {m.basis?.kind === 'report' ? (
                    <>
                      From{' '}
                      <TextLink href={`/reports/${m.basis.report.id}`}>{m.basis.report.reference}</TextLink>,
                      for the period to {formatDate(m.basis.periodEnd)}. Only verified figures count; a draft
                      moves nothing.
                    </>
                  ) : m.basis?.kind === 'repayment' ? (
                    `From the repayment received on ${formatDate(m.basis.receivedOn)}.`
                  ) : (
                    'Nothing verified yet: no published report or recorded repayment counts toward it.'
                  )}
                </p>
              </div>
            </Card>
          ) : null}
          <Card title="Details">
            <SummaryList
              columns={1}
              items={[
                { label: 'Due', value: formatDate(m.dueDate) },
                ...(progressed ? [{ label: 'Target', value: m.target }] : []),
                ...(m.description ? [{ label: 'What it means', value: m.description }] : []),
                {
                  label: 'Achieved',
                  value: m.achievedOn
                    ? `${formatDate(m.achievedOn)}${m.late ? ', after its due date' : ', on time'}`
                    : 'Not yet',
                },
                ...(m.confirmed
                  ? [
                      {
                        label: 'Confirmed',
                        value: (
                          <>
                            {m.confirmed.by}, {formatDate(m.confirmed.on)}, citing{' '}
                            <TextLink href={`/reports/${m.confirmed.report.id}`}>
                              {m.confirmed.report.reference}
                            </TextLink>
                            {m.confirmed.note ? `: ${m.confirmed.note}` : ''}
                          </>
                        ),
                      },
                    ]
                  : []),
                ...(m.cancelled
                  ? [
                      {
                        label: 'Cancelled',
                        value: `${m.cancelled.by}, ${formatDate(m.cancelled.on)}: ${m.cancelled.reason}`,
                      },
                    ]
                  : []),
              ]}
            />
          </Card>
        </div>
        {operator && isRevisable(m) ? (
          <aside className="flex flex-col gap-6 lg:sticky lg:top-6">
            {m.kind === 'activity' && actions.confirmMilestone ? (
              <Card title="Confirm it">
                {citable.length === 0 ? (
                  <p className="text-body-sm-normal text-surface-subtle">
                    An activity is confirmed by citing a published report on this transaction, and it has none
                    yet.
                  </p>
                ) : (
                  <form action={actions.confirmMilestone} className="flex flex-col gap-3">
                    <input type="hidden" name="id" value={m.id} />
                    <input type="hidden" name="back" value={back} />
                    <SelectField
                      label="The report that shows it"
                      name="reportId"
                      required
                      options={citable.map((r) => ({
                        value: r.id,
                        label: `${r.reference}${r.revision > 1 ? ` r${r.revision}` : ''} · to ${formatDate(r.period.to)}`,
                      }))}
                    />
                    <TextAreaField label="Note (optional)" name="note" rows={2} maxLength={2000} />
                    <Button type="submit" fullWidth>
                      Confirm achieved
                    </Button>
                  </form>
                )}
              </Card>
            ) : null}
            <Card title="Change it">
              <div className="flex flex-col gap-4">
                <ButtonLink href={`/milestones/${m.id}/edit`} variant="secondary" className="w-full">
                  Revise
                </ButtonLink>
                {!open ? (
                  <p className="border-t border-surface-faint pt-4 text-body-sm-normal text-surface-subtle">
                    Its verified figures meet it, so it cannot be cancelled. Revise it if its target or date
                    was set wrong; the change is recorded with your reason.
                  </p>
                ) : actions.cancelMilestone ? (
                  <details className="border-t border-surface-faint pt-4">
                    <summary className="cursor-pointer list-none text-label-sm-medium text-surface-subtle hover:text-surface-bold">
                      Cancel this milestone
                    </summary>
                    <form action={actions.cancelMilestone} className="mt-3 flex flex-col gap-3">
                      <input type="hidden" name="id" value={m.id} />
                      <input type="hidden" name="back" value={back} />
                      <TextAreaField
                        id="cancel-reason"
                        label="Why it no longer applies"
                        name="reason"
                        rows={3}
                        required
                        maxLength={2000}
                      />
                      <Button type="submit" variant="secondary" fullWidth>
                        Cancel milestone
                      </Button>
                    </form>
                  </details>
                ) : null}
              </div>
            </Card>
          </aside>
        ) : null}
      </div>
    </>
  );
}

function NotYours({ title }: { title: string }) {
  return (
    <Card>
      <EmptyState
        title={title}
        description="An analyst or administrator sets and changes milestones; a verifier reviews reports."
      />
    </Card>
  );
}

export async function NewMilestoneScreen({
  searchParams,
  actions,
}: {
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const q = await searchParams;
  const { data, viewer } = await requireMember('admin');
  const chosen = one(q.transactionId);
  const txs = (await data.transactions()).filter((t) => t.status === 'active');
  return (
    <>
      <PageCrumb label="Set a milestone" />
      <PageHeading
        title="Set a milestone"
        description="A target agreed on a transaction. Procurement and repayment are met by verified figures; an activity is confirmed by citing a published report."
      />
      <ActionMessages searchParams={searchParams} />
      {!can(viewer, 'setMilestone') || !actions.setMilestone ? (
        <NotYours title="Your role cannot set milestones" />
      ) : (
        <Card>
          <form action={actions.setMilestone} className="flex flex-col gap-5">
            <input
              type="hidden"
              name="back"
              value={`/milestones/new${chosen ? `?transactionId=${chosen}` : ''}`}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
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
              <SelectField
                label="Kind"
                name="kind"
                defaultValue="procurement"
                options={[
                  { value: 'procurement', label: 'Procurement' },
                  { value: 'repayment', label: 'Repayment' },
                  { value: 'activity', label: 'Activity' },
                ]}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <TextField label="Title" name="title" required maxLength={160} />
              <TextField
                label="Due"
                name="dueDate"
                type="date"
                required
                hint="Within the transaction’s term"
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField
                label="Target volume (procurement)"
                name="targetVolume"
                inputMode="decimal"
                hint="In the transaction’s unit, e.g. 100 or 82.5"
              />
              <TextField
                label="Target amount in ₦ (repayment)"
                name="targetAmount"
                inputMode="decimal"
                hint="Cumulative principal repaid, e.g. 30,000,000"
              />
            </div>
            <TextAreaField label="What it means (optional)" name="description" rows={3} maxLength={2000} />
            <div>
              <Button type="submit">Set milestone</Button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}

export async function EditMilestoneScreen({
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
  const m = await data.milestone(id);
  if (!m) notFound();
  const was = {
    title: m.title,
    description: m.description ?? '',
    dueDate: m.dueDate,
    targetVolume: m.kind === 'procurement' ? (m.targetVolume ?? '') : '',
    targetAmount: m.kind === 'repayment' ? (m.targetAmount ?? '') : '',
  };
  return (
    <>
      <PageCrumb label={`Revise ${m.title}`} />
      <PageHeading
        title="Revise the milestone"
        description="Each change is recorded with its old and new values and the reason you give."
      />
      <ActionMessages searchParams={searchParams} />
      {!can(viewer, 'changeMilestone') || !actions.reviseMilestone ? (
        <NotYours title="Your role cannot revise milestones" />
      ) : !isRevisable(m) ? (
        <Card>
          <EmptyState
            title={`This milestone is ${m.status === 'cancelled' ? 'cancelled' : 'confirmed'}`}
            description="A cancelled milestone, and an activity confirmed from a report, are final."
            action={<ButtonLink href={`/milestones/${m.id}`}>Back to the milestone</ButtonLink>}
          />
        </Card>
      ) : (
        <Card>
          <form action={actions.reviseMilestone} className="flex flex-col gap-5">
            <input type="hidden" name="id" value={m.id} />
            <input type="hidden" name="back" value={`/milestones/${m.id}/edit`} />
            {Object.entries(was).map(([k, v]) => (
              <input key={k} type="hidden" name={`was.${k}`} value={v} />
            ))}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <TextField label="Title" name="title" defaultValue={m.title} required maxLength={160} />
              <TextField label="Due" name="dueDate" type="date" defaultValue={m.dueDate} required />
            </div>
            {m.kind === 'procurement' ? (
              <TextField
                label={`Target volume (${m.unit ?? 't'})`}
                name="targetVolume"
                inputMode="decimal"
                defaultValue={m.targetVolume ?? ''}
                required
              />
            ) : null}
            {m.kind === 'repayment' && m.targetAmount ? (
              <TextField
                label="Target amount in ₦"
                name="targetAmount"
                inputMode="decimal"
                defaultValue={nairaInput(m.targetAmount)}
                required
              />
            ) : null}
            <TextAreaField
              label="What it means (optional)"
              name="description"
              rows={3}
              defaultValue={m.description ?? ''}
              maxLength={2000}
            />
            <TextAreaField label="Why it is changing" name="reason" rows={3} required maxLength={2000} />
            <div className="flex gap-3">
              <Button type="submit">Save revision</Button>
              <ButtonLink href={`/milestones/${m.id}`} variant="secondary">
                Cancel
              </ButtonLink>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
