import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  IconPlus,
  IdChip,
  ListPanel,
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
import { type AlertFilter, matchesAlertFilter } from '../data/types.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { formatDate, one, type SearchParams } from '../views/format.js';
import { AlertList, RecommendationList } from '../views/lists.js';
import { ActionMessages, Ref, TextLink } from '../views/primitives.js';
import { AlertStatusPill, Severity } from '../views/status.js';
import { pageHref, Pager, paginate } from '../views/paging.js';
import { AddRecommendation, RecommendationActions } from './recommendations.js';
import type { IdParams, PortalActions } from './shared.js';
import { Filters } from './shared.js';

export const ALERT_FILTERS: { value?: AlertFilter; label: string }[] = [
  { label: 'All' },
  { value: 'unresolved', label: 'Unresolved' },
  { value: 'open', label: 'Open' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'resolved', label: 'Resolved' },
];

export async function AlertsScreen({
  portal,
  searchParams,
  actions = {},
}: {
  portal: PortalId;
  searchParams: SearchParams;
  actions?: PortalActions;
}) {
  const q = await searchParams;
  const { data, viewer } = await requireMember(portal);
  const all = await data.alerts();
  const status = ALERT_FILTERS.find((t) => t.value === one(q.status))?.value;
  const items = status ? all.filter((a) => matchesAlertFilter(status, a)) : all;
  const paged = paginate(items, one(q.page));
  return (
    <>
      <PageHeading title="Risk alerts" />
      <ActionMessages searchParams={searchParams} />
      <ListPanel
        label="Risk alerts"
        toolbar={
          <>
            <Filters
              base="/alerts"
              current={status}
              items={ALERT_FILTERS.map((t) => ({
                ...t,
                count: t.value ? all.filter((a) => matchesAlertFilter(t.value!, a)).length : all.length,
              }))}
            />
            {portal === 'admin' ? (
              <span className="ml-auto flex items-center gap-2">
                {can(viewer, 'runAlertRules') && actions.runAlertRules ? (
                  <form action={actions.runAlertRules}>
                    <input type="hidden" name="back" value={pageHref('/alerts', { status }, paged.page)} />
                    <Button type="submit" variant="secondary" size="sm">
                      Run the rules now
                    </Button>
                  </form>
                ) : null}
                {can(viewer, 'raiseAlert') ? (
                  <ButtonLink href="/alerts/new" size="sm">
                    <IconPlus size={16} />
                    Raise an alert
                  </ButtonLink>
                ) : null}
              </span>
            ) : null}
          </>
        }
      >
        <AlertList items={paged.items} />
        <Pager base="/alerts" query={{ status }} paged={paged} />
      </ListPanel>
    </>
  );
}

export async function AlertScreen({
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
  const a = await data.alert(id);
  if (!a) notFound();
  const admin = portal === 'admin';
  const back = `/alerts/${id}`;
  const recs = await data.recommendations({ transactionId: a.transaction.id, alertId: a.id });
  const tx = admin ? await data.transaction(a.transaction.id) : undefined;
  return (
    <>
      <PageCrumb label={a.title} />
      <RecordHeader
        chips={
          <>
            <IdChip
              label="Transaction"
              value={
                <TextLink href={`/transactions/${a.transaction.id}`}>{a.transaction.reference}</TextLink>
              }
            />
            <Severity level={a.severity} />
            <AlertStatusPill status={a.status} />
          </>
        }
        title={a.title}
        meta={`${a.transaction.investee} · raised ${formatDate(a.raisedOn)}${a.raisedBy ? ` by ${a.raisedBy}` : ''}`}
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          {a.detail ? (
            <Card title="What Prudent saw">
              <p className="max-w-prose whitespace-pre-line text-body-base-normal text-surface-bold">
                {a.detail}
              </p>
            </Card>
          ) : null}
          {a.observations.length > 0 ? (
            <Card title="Seen" count={a.observations.length} padded={false}>
              <ol className="flex flex-col divide-y divide-surface-faint">
                {a.observations.map((o, i) => (
                  <li key={i} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-4 px-5 py-3.5">
                    <span className="text-label-sm-normal text-surface-subtle">{formatDate(o.on)}</span>
                    <span className="flex flex-col gap-0.5">
                      <span className="text-body-sm-medium text-surface-bold">{o.detail}</span>
                      <span className="text-label-xs-normal text-surface-subtle">
                        {o.report ? (
                          <Ref className="text-surface-subtle">{o.report}</Ref>
                        ) : a.rule === 'milestone_overdue' ? (
                          'Milestone check'
                        ) : (
                          'Market data check'
                        )}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
          ) : null}
          <Card title="Recommendations" count={recs.length} padded={false}>
            <RecommendationList
              items={recs}
              empty="Nothing has been recommended in answer to this alert yet."
              action={(r) => (
                <RecommendationActions r={r} portal={portal} viewer={viewer} actions={actions} back={back} />
              )}
            />
            {admin &&
            can(viewer, 'addRecommendation') &&
            tx?.status === 'active' &&
            actions.addRecommendation ? (
              <AddRecommendation
                txId={a.transaction.id}
                alertId={a.id}
                back={back}
                action={actions.addRecommendation}
              />
            ) : null}
          </Card>
          <Card title="History">
            <SummaryList
              columns={1}
              items={[
                {
                  label: 'Acknowledged',
                  value: a.acknowledged
                    ? `${a.acknowledged.by}, ${formatDate(a.acknowledged.on)}${a.acknowledged.note ? `: ${a.acknowledged.note}` : ''}`
                    : 'Not yet',
                },
                ...(a.cleared
                  ? [
                      {
                        label: 'Back within its condition',
                        value: `${formatDate(a.cleared.on)}${a.cleared.report ? `, by ${a.cleared.report}` : ''}`,
                      },
                    ]
                  : []),
                {
                  label: 'Resolved',
                  value: a.resolved
                    ? `${a.resolved.by}, ${formatDate(a.resolved.on)}: ${a.resolved.note}`
                    : 'Not yet',
                },
              ]}
            />
          </Card>
        </div>
        {admin && a.status !== 'resolved' && actions.resolveAlert && actions.acknowledgeAlert ? (
          <aside className="flex flex-col gap-6 lg:sticky lg:top-6">
            <Card title="Resolve">
              <form action={actions.resolveAlert} className="flex flex-col gap-3">
                <input type="hidden" name="id" value={a.id} />
                <input type="hidden" name="back" value={back} />
                <TextAreaField
                  id="resolve-note"
                  label="How it was resolved"
                  name="note"
                  rows={3}
                  placeholder="e.g. PMR-2026-0007 verifies 98 t"
                  required
                />
                <Button type="submit" fullWidth>
                  Resolve
                </Button>
              </form>
              {a.status === 'open' ? (
                <details className="mt-4 border-t border-surface-faint pt-4">
                  <summary className="cursor-pointer list-none text-label-sm-medium text-surface-subtle hover:text-surface-bold">
                    Acknowledge it for now
                  </summary>
                  <form action={actions.acknowledgeAlert} className="mt-3 flex flex-col gap-3">
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="back" value={back} />
                    <TextAreaField
                      id="acknowledge-note"
                      label="What you are doing about it"
                      name="note"
                      rows={3}
                    />
                    <Button type="submit" variant="secondary" fullWidth>
                      Acknowledge
                    </Button>
                  </form>
                </details>
              ) : null}
            </Card>
          </aside>
        ) : null}
      </div>
    </>
  );
}

/** Prudent raises an alert from what it saw: one the rules would not raise on their own. */
export async function NewAlertScreen({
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
  return (
    <>
      <PageCrumb label="Raise an alert" />
      <PageHeading
        title="Raise an alert"
        description="For something a visit or a conversation showed that the rules would not catch. The investor and investee see it on their transaction."
      />
      <ActionMessages searchParams={searchParams} />
      {!can(viewer, 'raiseAlert') || !actions.raiseAlert ? (
        <Card>
          <EmptyState
            title="Your role cannot raise alerts"
            description="An analyst or administrator raises them; anyone at Prudent can acknowledge and resolve them."
          />
        </Card>
      ) : (
        <Card>
          <form action={actions.raiseAlert} className="flex flex-col gap-5">
            <input
              type="hidden"
              name="back"
              value={`/alerts/new${chosen ? `?transactionId=${chosen}` : ''}`}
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <TextField label="What it is about" name="title" required maxLength={200} />
              <SelectField
                label="Severity"
                name="severity"
                defaultValue="medium"
                options={[
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                ]}
              />
            </div>
            <TextAreaField label="What you saw" name="detail" rows={5} required maxLength={4000} />
            <div>
              <Button type="submit">Raise the alert</Button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}

// ── the rest ─────────────────────────────────────────────────────────────────────────────────────
