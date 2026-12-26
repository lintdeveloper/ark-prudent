import {
  Button,
  ButtonLink,
  Card,
  Figures,
  IconPlus,
  IdChip,
  ListPanel,
  MoneyText,
  PageHeading,
  RecordHeader,
  SelectField,
  TextAreaField,
  TextField,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import { can } from '../auth/permissions.js';
import { CopyButton, PageCrumb } from '../client/index.js';
import { DEMO_TODAY } from '../lib/today.js';
import { needsAttention, type TransactionDetail } from '../data/types.js';
import type { PortalId } from '../lib/portals.js';
import { requireMember } from '../server/member.js';
import { formatDate, one, type SearchParams } from '../views/format.js';
import {
  ActivityList,
  AlertList,
  MilestoneList,
  RecommendationList,
  RepaymentTable,
  ReportList,
  TransactionList,
} from '../views/lists.js';
import { ActionMessages, Tabs } from '../views/primitives.js';
import { TransactionStatus } from '../views/status.js';
import { MarketCard, TransactionFacts, VerifiedCard } from '../views/transaction.js';
import type { ActionFn, IdParams, PortalActions } from './shared.js';
import { ListCount, repaidPct } from './shared.js';

export async function TransactionsScreen({ portal }: { portal: PortalId }) {
  const { data } = await requireMember(portal);
  const txs = await data.transactions();
  return (
    <>
      <PageHeading title="Transactions" />
      <ListPanel label="Transactions" toolbar={<ListCount n={txs.length} word="transaction" />}>
        <TransactionList
          items={txs}
          show={portal === 'investor' ? 'investor' : portal === 'investee' ? 'investee' : 'both'}
        />
      </ListPanel>
    </>
  );
}

export const TX_TABS = ['overview', 'reports', 'repayments', 'milestones', 'activity'] as const;

export type TxTab = (typeof TX_TABS)[number];

export async function TransactionScreen({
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
  const q = await searchParams;
  const { data, viewer } = await requireMember(portal);
  const tx = await data.transaction(id);
  if (!tx) notFound();
  const [reports, alerts, milestones, recs, market, activity] = await Promise.all([
    data.reports({ transactionId: id }),
    data.alerts({ transactionId: id }),
    data.milestones({ transactionId: id }),
    data.recommendations({ transactionId: id }),
    data.market(id),
    data.activity({ transactionId: id, limit: 50 }),
  ]);
  const asked = one(q.tab) ?? '';
  const tab: TxTab = (TX_TABS as readonly string[]).includes(asked) ? (asked as TxTab) : 'overview';
  const admin = portal === 'admin';
  const active = tx.status === 'active';
  const canRecordRepayment =
    admin && can(viewer, 'recordRepayment') && active && Boolean(actions.recordRepayment);
  const base = `/transactions/${id}`;
  const back = tab === 'overview' ? base : `${base}?tab=${tab}`;
  const openAlerts = alerts.filter(needsAttention);
  const counterparty =
    portal === 'investor'
      ? tx.investee.name
      : portal === 'investee'
        ? tx.investor.name
        : `${tx.investor.name} → ${tx.investee.name}`;

  return (
    <>
      <PageCrumb label={tx.reference} />
      <RecordHeader
        chips={
          <>
            <IdChip
              label="Reference"
              value={tx.reference}
              action={<CopyButton value={tx.reference} label="Copy reference" />}
            />
            <TransactionStatus status={tx.status} />
          </>
        }
        title={`${tx.commodity} · ${counterparty}`}
        meta={`${formatDate(tx.startDate)} to ${formatDate(tx.maturityDate)} · ${tx.expectedVolume} t agreed`}
        actions={
          admin ? (
            <>
              {canRecordRepayment ? (
                <ButtonLink href={`${base}?tab=repayments#record`} variant="secondary">
                  Record repayment
                </ButtonLink>
              ) : null}
              {can(viewer, 'draftReport') && active ? (
                <ButtonLink href={`/reports/new?transactionId=${id}`}>
                  <IconPlus size={16} />
                  New report
                </ButtonLink>
              ) : null}
            </>
          ) : undefined
        }
      >
        <Figures
          lead={{
            label: 'Outstanding',
            value: <MoneyText amount={tx.outstandingPrincipal} currency={tx.currency} size="xl" compact />,
            detail: `Matures ${formatDate(tx.maturityDate)}`,
          }}
          items={[
            {
              label: 'Capital deployed',
              value: <MoneyText amount={tx.capitalDeployed} currency={tx.currency} size="md" compact />,
            },
            {
              label: 'Repaid',
              value: <MoneyText amount={tx.principalRepaid} currency={tx.currency} size="md" compact />,
              detail: `${repaidPct(tx.principalRepaid, tx.capitalDeployed)} %`,
            },
            {
              label: 'Verified procured',
              value: tx.verified ? `${tx.verified.verifiedVolume} ${tx.unit}` : '—',
              detail: tx.verified ? `of ${tx.expectedVolume} t agreed` : 'No report published yet',
            },
          ]}
        />
        <Tabs
          inBand
          base={base}
          current={tab}
          tabs={[
            { value: 'overview', label: 'Overview' },
            { value: 'reports', label: 'Reports', count: reports.length },
            { value: 'repayments', label: 'Repayments', count: tx.repayments.length },
            { value: 'milestones', label: 'Milestones', count: milestones.length },
            { value: 'activity', label: 'Activity' },
          ]}
        />
      </RecordHeader>
      <ActionMessages searchParams={searchParams} />

      <div className="flex flex-col gap-6">
        {tab === 'overview' ? (
          <>
            {openAlerts.length > 0 ? (
              <Card title="Alerts" count={openAlerts.length} padded={false}>
                <AlertList items={openAlerts} linked={admin} />
              </Card>
            ) : null}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <VerifiedCard tx={tx} />
              <MarketCard market={market} />
            </div>
            <Card
              title="Recommendations"
              count={recs.filter((r) => r.status === 'open').length}
              padded={false}
            >
              <RecommendationList
                items={recs}
                action={
                  admin && can(viewer, 'completeRecommendation') && actions.completeRecommendation
                    ? (r) => (
                        <CompleteRecommendation
                          id={r.id}
                          back={back}
                          action={actions.completeRecommendation!}
                        />
                      )
                    : undefined
                }
              />
              {admin && can(viewer, 'addRecommendation') && active && actions.addRecommendation ? (
                <AddRecommendation txId={id} back={back} action={actions.addRecommendation} />
              ) : null}
            </Card>
            <Card title="Terms">
              <TransactionFacts tx={tx} />
            </Card>
          </>
        ) : null}

        {tab === 'reports' ? (
          <ListPanel>
            <ReportList
              items={reports}
              empty={
                admin
                  ? 'No reports yet. Start one with “New report”.'
                  : 'Reports appear here once Prudent publishes them.'
              }
            />
          </ListPanel>
        ) : null}

        {tab === 'repayments' ? (
          <>
            <ListPanel>
              <RepaymentTable items={tx.repayments} />
            </ListPanel>
            {canRecordRepayment && actions.recordRepayment ? (
              <RecordRepayment tx={tx} back={back} action={actions.recordRepayment} />
            ) : null}
          </>
        ) : null}

        {tab === 'milestones' ? (
          <ListPanel>
            <MilestoneList items={milestones} showTransaction={false} />
          </ListPanel>
        ) : null}

        {tab === 'activity' ? (
          <ListPanel>
            <ActivityList items={activity} showTransaction={false} />
          </ListPanel>
        ) : null}
      </div>
    </>
  );
}

export function RecordRepayment({
  tx,
  back,
  action,
}: {
  tx: TransactionDetail;
  back: string;
  action: ActionFn;
}) {
  return (
    <section id="record" className="scroll-mt-6">
      <Card
        title="Record a repayment"
        description={
          <>
            <MoneyText amount={tx.outstandingPrincipal} currency={tx.currency} size="xs" /> is outstanding. A
            repayment recorded in error is reversed, never edited.
          </>
        }
      >
        <form action={action} className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <input type="hidden" name="transactionId" value={tx.id} />
          <input type="hidden" name="back" value={back} />
          <TextField label="Amount (₦)" name="amount" inputMode="decimal" placeholder="5,000,000" required />
          <TextField label="Reference" name="reference" placeholder="RCPT-…" required />
          <TextField label="Received on" name="receivedOn" type="date" defaultValue={DEMO_TODAY} required />
          <div className="sm:col-span-3">
            <Button type="submit">Record repayment</Button>
          </div>
        </form>
      </Card>
    </section>
  );
}

/** "Mark done" asks how it was confirmed: the API records that note and refuses without one. */
export function CompleteRecommendation({ id, back, action }: { id: string; back: string; action: ActionFn }) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-label-xs-medium text-surface-bold underline underline-offset-4 hover:text-brand-bold">
        Mark done
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="back" value={back} />
        <TextField id={`note-${id}`} label="How was it confirmed?" name="note" required className="flex-1" />
        <Button type="submit" size="sm">
          Confirm
        </Button>
      </form>
    </details>
  );
}

export function AddRecommendation({ txId, back, action }: { txId: string; back: string; action: ActionFn }) {
  return (
    <details className="border-t border-surface-faint">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-label-sm-medium text-surface-subtle hover:text-surface-bold">
        <IconPlus size={16} />
        Add a recommendation
      </summary>
      <form action={action} className="flex flex-col gap-4 px-5 pb-5">
        <input type="hidden" name="transactionId" value={txId} />
        <input type="hidden" name="back" value={back} />
        <TextField label="Recommendation" name="title" required />
        <TextAreaField label="Detail" name="detail" rows={3} required />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <SelectField
            label="Priority"
            name="priority"
            defaultValue="medium"
            options={[
              { value: 'high', label: 'High' },
              { value: 'medium', label: 'Medium' },
              { value: 'low', label: 'Low' },
            ]}
          />
          <SelectField
            label="For"
            name="responsible"
            defaultValue="investee"
            options={[
              { value: 'investee', label: 'The investee' },
              { value: 'prudent', label: 'Prudent' },
              { value: 'investor', label: 'The investor' },
            ]}
          />
          <TextField label="Due (required for the investee)" name="dueDate" type="date" />
        </div>
        <div>
          <Button type="submit">Record recommendation</Button>
        </div>
      </form>
    </details>
  );
}

// ── reports ──────────────────────────────────────────────────────────────────────────────────────
