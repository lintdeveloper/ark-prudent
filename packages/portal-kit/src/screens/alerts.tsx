import {
  Button,
  Card,
  IdChip,
  ListPanel,
  PageHeading,
  RecordHeader,
  SummaryList,
  TextAreaField,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import { PageCrumb } from '../client/index.js';
import type { AlertStatus as AlertStatusValue } from '../data/types.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { formatDate, one, type SearchParams } from '../views/format.js';
import { AlertList } from '../views/lists.js';
import { ActionMessages, Ref, TextLink } from '../views/primitives.js';
import { AlertStatusPill, Severity } from '../views/status.js';
import type { IdParams, PortalActions } from './shared.js';
import { Filters } from './shared.js';

export const ALERT_FILTERS: { value?: AlertStatusValue; label: string }[] = [
  { label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'resolved', label: 'Resolved' },
];

export async function AlertsScreen({
  portal,
  searchParams,
}: {
  portal: PortalId;
  searchParams: SearchParams;
}) {
  const q = await searchParams;
  const { data } = await requireMember(portal);
  const all = await data.alerts();
  const status = ALERT_FILTERS.find((t) => t.value === one(q.status))?.value;
  const items = status ? all.filter((a) => a.status === status) : all;
  return (
    <>
      <PageHeading title="Risk alerts" />
      <ListPanel
        label="Risk alerts"
        toolbar={
          <Filters
            base="/alerts"
            current={status}
            items={ALERT_FILTERS.map((t) => ({
              ...t,
              count: t.value ? all.filter((a) => a.status === t.value).length : all.length,
            }))}
          />
        }
      >
        <AlertList items={items} linked={portal === 'admin'} />
      </ListPanel>
    </>
  );
}

export async function AlertScreen({
  params,
  searchParams,
  actions,
}: {
  params: IdParams;
  searchParams: SearchParams;
  actions: PortalActions;
}) {
  const { id } = await params;
  const { data } = await requireMember('admin');
  const a = await data.alert(id);
  if (!a) notFound();
  const back = `/alerts/${id}`;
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
        meta={`${a.transaction.investee} · raised ${formatDate(a.raisedOn)}`}
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          <Card title="Seen" count={a.observations.length} padded={false}>
            <ol className="flex flex-col divide-y divide-surface-faint">
              {a.observations.map((o, i) => (
                <li key={i} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-4 px-5 py-3.5">
                  <span className="text-label-sm-normal text-surface-subtle">{formatDate(o.on)}</span>
                  <span className="flex flex-col gap-0.5">
                    <span className="text-body-sm-medium text-surface-bold">{o.detail}</span>
                    <span className="text-label-xs-normal text-surface-subtle">
                      {o.report ? <Ref className="text-surface-subtle">{o.report}</Ref> : 'Market data check'}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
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
        {a.status !== 'resolved' ? (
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

// ── the rest ─────────────────────────────────────────────────────────────────────────────────────
