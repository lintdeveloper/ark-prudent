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
  TextField,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import { can } from '../auth/permissions.js';
import { CopyButton, PageCrumb } from '../client/index.js';
import { today } from '../lib/today.js';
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
import { ActionMessages, Tabs, TextLink } from '../views/primitives.js';
import { TransactionStatus } from '../views/status.js';
import { Pager, paginate } from '../views/paging.js';
import { MarketCard, TransactionFacts, VerifiedCard } from '../views/transaction.js';
import type { ActionFn, IdParams, PortalActions } from './shared.js';
import { ListCount, repaidPct } from './shared.js';
import { AddRecommendation, RecommendationActions } from './recommendations.js';
import {
  AccessGrantList,
  AmendmentHistory,
  ClosedCard,
  CloseTransaction,
  isReversible,
  ReverseRepayment,
} from './transaction-terms.js';

export async function TransactionsScreen({
  portal,
  searchParams,
}: {
  portal: PortalId;
  searchParams?: SearchParams;
}) {
  const q = searchParams ? await searchParams : {};
  const { data, viewer } = await requireMember(portal);
  const txs = await data.transactions();
  const paged = paginate(txs, one(q.page));
  const canOpen = portal === 'admin' && can(viewer, 'openTransaction');
  return (
    <>
      <PageHeading
        title="Transactions"
        actions={
          canOpen ? (
            <ButtonLink href="/transactions/new">
              <IconPlus size={16} />
              Open a transaction
            </ButtonLink>
          ) : undefined
        }
      />
      <ListPanel label="Transactions" toolbar={<ListCount n={txs.length} word="transaction" />}>
        <TransactionList
          items={paged.items}
          show={portal === 'investor' ? 'investor' : portal === 'investee' ? 'investee' : 'both'}
        />
        <Pager base="/transactions" paged={paged} />
      </ListPanel>
    </>
  );
}

export const TX_TABS = ['overview', 'reports', 'repayments', 'milestones', 'activity', 'history'] as const;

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
    data.activity({ transactionId: id, limit: Number.POSITIVE_INFINITY }),
  ]);
  const asked = one(q.tab) ?? '';
  const tab: TxTab = (TX_TABS as readonly string[]).includes(asked) ? (asked as TxTab) : 'overview';
  const activityPage = paginate(activity, one(q.page));
  const [amendments, grants] =
    tab === 'history' ? await Promise.all([data.amendments(id), data.accessGrants(id)]) : [[], []];
  const admin = portal === 'admin';
  const active = tx.status === 'active';
  const canRaise = admin && active && can(viewer, 'raiseAlert');
  const canRecordRepayment =
    admin && can(viewer, 'recordRepayment') && active && Boolean(actions.recordRepayment);
  const canAmend = admin && active && can(viewer, 'amendTransaction') && Boolean(actions.amendTransaction);
  const canClose = admin && active && can(viewer, 'closeTransaction') && Boolean(actions.closeTransaction);
  const canReverse = admin && active && can(viewer, 'reverseRepayment') && Boolean(actions.reverseRepayment);
  const base = `/transactions/${id}`;
  const back = tab === 'overview' ? base : `${base}?tab=${tab}`;
  const unresolvedAlerts = alerts.filter(needsAttention);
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
        meta={`${formatDate(tx.startDate)} to ${formatDate(tx.maturityDate)} · ${tx.expectedVolume} ${tx.unit} agreed`}
        actions={
          admin ? (
            <>
              {canAmend ? (
                <ButtonLink href={`${base}/amend`} variant="secondary">
                  Change terms
                </ButtonLink>
              ) : null}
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
              detail: tx.verified ? `of ${tx.expectedVolume} ${tx.unit} agreed` : 'No report published yet',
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
            { value: 'history', label: 'History' },
          ]}
        />
      </RecordHeader>
      <ActionMessages searchParams={searchParams} />

      <div className="flex flex-col gap-6">
        {tab === 'overview' ? (
          <>
            {tx.closed ? <ClosedCard closed={tx.closed} /> : null}
            {unresolvedAlerts.length > 0 || canRaise ? (
              <Card
                title="Alerts"
                count={unresolvedAlerts.length}
                padded={false}
                actions={
                  canRaise ? (
                    <TextLink href={`/alerts/new?transactionId=${id}`}>Raise an alert</TextLink>
                  ) : undefined
                }
              >
                <AlertList items={unresolvedAlerts} empty="Nothing open on this transaction." />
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
                action={(r) => (
                  <RecommendationActions
                    r={r}
                    portal={portal}
                    viewer={viewer}
                    actions={actions}
                    back={back}
                  />
                )}
              />
              {admin && can(viewer, 'addRecommendation') && active && actions.addRecommendation ? (
                <AddRecommendation txId={id} back={back} action={actions.addRecommendation} />
              ) : null}
            </Card>
            <Card
              title="Terms"
              actions={canAmend ? <TextLink href={`${base}/amend`}>Change terms</TextLink> : undefined}
            >
              <TransactionFacts tx={tx} />
            </Card>
            {canClose && actions.closeTransaction ? (
              <CloseTransaction tx={tx} back={back} action={actions.closeTransaction} />
            ) : null}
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
              <RepaymentTable
                items={tx.repayments}
                action={
                  canReverse && actions.reverseRepayment
                    ? (r) =>
                        isReversible(r) ? (
                          <ReverseRepayment
                            txId={id}
                            repayment={r}
                            back={back}
                            action={actions.reverseRepayment!}
                          />
                        ) : null
                    : undefined
                }
              />
            </ListPanel>
            {canRecordRepayment && actions.recordRepayment ? (
              <RecordRepayment tx={tx} back={back} action={actions.recordRepayment} />
            ) : null}
          </>
        ) : null}

        {tab === 'milestones' ? (
          <ListPanel
            toolbar={
              admin && active && can(viewer, 'setMilestone') ? (
                <span className="ml-auto">
                  <TextLink href={`/milestones/new?transactionId=${id}`}>Set a milestone</TextLink>
                </span>
              ) : undefined
            }
          >
            <MilestoneList items={milestones} showTransaction={false} />
          </ListPanel>
        ) : null}

        {tab === 'history' ? (
          <>
            <Card title="Changes to the terms" count={amendments.length} padded={false}>
              <AmendmentHistory items={amendments} />
            </Card>
            <Card title="Access" padded={false}>
              <AccessGrantList items={grants} />
            </Card>
          </>
        ) : null}

        {tab === 'activity' ? (
          <ListPanel>
            <ActivityList items={activityPage.items} showTransaction={false} />
            <Pager base={base} query={{ tab: 'activity' }} paged={activityPage} />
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
          <TextField label="Received on" name="receivedOn" type="date" defaultValue={today()} required />
          <div className="sm:col-span-3">
            <Button type="submit">Record repayment</Button>
          </div>
        </form>
      </Card>
    </section>
  );
}

// ── reports ──────────────────────────────────────────────────────────────────────────────────────
