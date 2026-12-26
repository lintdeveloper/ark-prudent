import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  Figures,
  IconHourglass,
  IconLightbulb,
  IconMilestones,
  IconPlus,
  IconPublished,
  IconReview,
  IconWarning,
  IdChip,
  ListPanel,
  MoneyText,
  Notice,
  PageHeading,
  RecordHeader,
  SelectField,
  StatusPill,
  SummaryList,
  TextAreaField,
  TextField,
  cx,
} from '@ark-prudent/ui';
import { notFound } from 'next/navigation.js';
import type { ReactNode } from 'react';
import type { formActions } from './actions.js';
import { CopyButton, PageCrumb } from './client.js';
import { can, workedOn } from './permissions.js';
import { DEMO_TODAY } from './data/demo.js';
import type { AlertStatus as AlertStatusValue, ReportStatus as ReportStatusValue, TransactionDetail } from './data/types.js';
import type { PortalId } from './portals.js';
import { roleLabel } from './roles.js';
import { requireMember } from './server.js';
import {
  ActionMessages,
  ActivityList,
  AlertList,
  AttentionTile,
  BookPanel,
  AlertStatusPill,
  MarketCard,
  MilestoneList,
  RecommendationList,
  Ref,
  RepaymentTable,
  ReportBody,
  ReportList,
  ReportStatusPill,
  ReviewTrail,
  Severity,
  Tabs,
  TransactionFacts,
  TransactionList,
  TextLink,
  TransactionStatus,
  VerifiedCard,
  formatDate,
  one,
  type SearchParams,
} from './views.js';

/**
 * The screens, shared by the three portals. Each takes the portal it is rendered in and, where it
 * offers controls, the server actions the portal exported (`'use server'` modules live in each app,
 * so Next's Origin check runs on every one). What a person can do is decided by who they are:
 * the actions refuse anything else with the same codes the API uses, and the screens avoid
 * OFFERING what would be refused.
 */

type ActionFn = (form: FormData) => Promise<void>;
export type PortalActions = Partial<Record<keyof ReturnType<typeof formActions>, ActionFn>>;
type IdParams = Promise<{ id: string }>;

const MORE = 'rounded-sm text-label-sm-medium text-brand-bold underline-offset-4 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-brand';

/**
 * A list's filters, as a segmented control of links (?status=…) with counts, so a filtered list has
 * a URL and works without JavaScript. It sits in the list's toolbar.
 */
function Filters({ base, current, items }: { base: string; current: string | undefined; items: { value?: string; label: string; count: number }[] }) {
  return (
    <nav aria-label="Filter" className="inline-flex max-w-full overflow-x-auto rounded-lg border border-surface-subtle bg-surface-flat p-0.5 shadow-xs">
      {items.map((t) => {
        const active = t.value === current;
        return (
          <a
            key={t.label}
            href={t.value ? `${base}?status=${t.value}` : base}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-label-sm-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-brand',
              active ? 'bg-surface-subtle text-surface-bold shadow-xs' : 'text-surface-subtle hover:text-surface-bold',
            )}
          >
            {t.label}
            <span className={cx('tabular-nums', active ? 'text-surface-subtle' : 'text-surface-muted')}>{t.count}</span>
          </a>
        );
      })}
    </nav>
  );
}

/** The quiet count at the start of a list's toolbar: "3 transactions". */
function ListCount({ n, word }: { n: number; word: string }) {
  return <span className="px-1 text-label-base-medium text-surface-subtle">{plural(n, word)}</span>;
}

const repaidPct = (repaid: string, deployed: string) => (Number(deployed) > 0 ? Math.round((Number(repaid) / Number(deployed)) * 100) : 0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

// ── overview, per audience ───────────────────────────────────────────────────────────────────────

export async function InvestorOverview({ searchParams }: { searchParams: SearchParams }) {
  const { me, data } = await requireMember('investor');
  const [p, txs, alerts, activity, milestones, published] = await Promise.all([
    data.portfolio(),
    data.transactions(),
    data.alerts({ status: 'open' }),
    data.activity({ limit: 6 }),
    data.milestones(),
    data.reports({ status: 'published' }),
  ]);
  const overdue = milestones.filter((m) => m.status === 'overdue');
  const attention = alerts.length + overdue.length;
  const latest = published[0];
  return (
    <>
      <PageHeading visible title={`Welcome back, ${firstName(me.user.displayName)}`} description={`${me.organization.name} · ${formatDate(DEMO_TODAY)}`} />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <BookPanel portfolio={p} transactions={txs} title="Your book" lead="Outstanding exposure" />
        <div className="grid grid-cols-1 content-start gap-3 sm:grid-cols-3 xl:grid-cols-1">
          <span className="hidden px-1 pt-2.5 text-label-sm-semibold text-surface-bold xl:block">At a glance</span>
          <AttentionTile href="/alerts" icon={IconWarning} tone="warning" label="Open alerts" value={alerts.length} detail={alerts.length ? 'Prudent is on it' : 'nothing open'} />
          <AttentionTile href="#needs-attention" icon={IconHourglass} tone="negative" label="Late milestones" value={overdue.length} />
          <AttentionTile
            href={latest ? `/reports/${latest.id}` : '/reports'}
            icon={IconPublished}
            tone="brand"
            label="Verified reports"
            value={published.length}
            detail={latest ? `latest ${formatDate(latest.publishedOn ?? latest.visitDate)}` : undefined}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Card id="needs-attention" title="Needs attention" count={attention} padded={false}>
          {attention === 0 ? (
            <AlertList items={[]} empty="No open alerts and no late milestones." />
          ) : (
            <>
              {alerts.length > 0 ? <AlertList items={alerts} linked={false} /> : null}
              {overdue.length > 0 ? (
                <div className={cx(alerts.length > 0 && 'border-t border-surface-faint')}>
                  <MilestoneList items={overdue} />
                </div>
              ) : null}
            </>
          )}
        </Card>
        <Card title="Recent activity" actions={<a href="/activity" className={MORE}>View all</a>} padded={false}>
          <ActivityList items={activity} />
        </Card>
      </div>
    </>
  );
}

export async function InvesteeOverview({ searchParams }: { searchParams: SearchParams }) {
  const { me, data } = await requireMember('investee');
  const [p, txs, milestones, recs] = await Promise.all([data.portfolio(), data.transactions(), data.milestones(), data.recommendations()]);
  const forUs = recs.filter((r) => r.responsible === 'investee' && r.status === 'open');
  const next = milestones.filter((m) => m.status !== 'achieved' && m.status !== 'cancelled');
  const overdue = next.filter((m) => m.status === 'overdue');
  const upcoming = next.filter((m) => m.status === 'upcoming').sort((a, b) => a.daysToDue - b.daysToDue);
  const soonest = upcoming[0];
  const nextMaturity = txs.filter((t) => t.status === 'active').map((t) => t.maturityDate).sort()[0];
  return (
    <>
      <PageHeading visible title={`Welcome back, ${firstName(me.user.displayName)}`} description={`${me.organization.name} · ${formatDate(DEMO_TODAY)}`} />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <BookPanel
          portfolio={p}
          transactions={txs}
          title="Your financing"
          lead={nextMaturity ? `Principal still to repay · next maturity ${formatDate(nextMaturity)}` : 'Principal still to repay'}
          deployed="Received"
          counterparty="investor"
        />
        <div className="grid grid-cols-1 content-start gap-3 sm:grid-cols-3 xl:grid-cols-1">
          <span className="hidden px-1 pt-2.5 text-label-sm-semibold text-surface-bold xl:block">Your next steps</span>
          <AttentionTile href="#asked" icon={IconLightbulb} tone="warning" label="Asked of you" value={forUs.length} detail={forUs.length ? 'open recommendations' : 'nothing open'} />
          <AttentionTile href="/milestones" icon={IconHourglass} tone="negative" label="Late milestones" value={overdue.length} />
          <AttentionTile
            href="/milestones"
            icon={IconMilestones}
            tone="brand"
            label="Coming up"
            value={upcoming.length}
            detail={soonest ? (soonest.daysToDue === 0 ? 'next due today' : `next in ${soonest.daysToDue} day${soonest.daysToDue === 1 ? '' : 's'}`) : undefined}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Card title="Milestones" count={next.length} actions={<a href="/milestones" className={MORE}>View all</a>} padded={false}>
          <MilestoneList items={next} />
        </Card>
        <Card id="asked" title="Asked of you" count={forUs.length} padded={false}>
          <RecommendationList items={forUs} />
        </Card>
      </div>
    </>
  );
}

// ── overview, admin ──────────────────────────────────────────────────────────────────────────────

export async function AdminOverview({ searchParams }: { searchParams: SearchParams }) {
  const { me, data, viewer } = await requireMember('admin');
  const [p, txs, submitted, drafts, alerts, milestones, activity] = await Promise.all([
    data.portfolio(),
    data.transactions(),
    data.reports({ status: 'submitted' }),
    data.reports({ status: 'draft' }),
    data.alerts(),
    data.milestones(),
    data.activity({ limit: 6 }),
  ]);
  const open = alerts.filter((a) => a.status !== 'resolved');
  const unacknowledged = open.filter((a) => a.status === 'open').length;
  const overdue = milestones.filter((m) => m.status === 'overdue');
  // An analyst's queue is what they still have to finish; anyone else's is what they may publish.
  const analyst = viewer.role === 'prudent_analyst';
  const mine = analyst ? drafts : submitted.filter((r) => !workedOn(r, viewer));
  return (
    <>
      <PageHeading
        visible
        title={`Welcome back, ${firstName(me.user.displayName)}`}
        description={`${roleLabel(me.role)} · ${formatDate(DEMO_TODAY)}`}
        actions={
          can(viewer, 'draftReport') ? (
            <ButtonLink href="/reports/new">
              <IconPlus size={16} />
              New report
            </ButtonLink>
          ) : undefined
        }
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <BookPanel portfolio={p} transactions={txs.filter((t) => t.status === 'active')} />
        <div className="grid grid-cols-1 content-start gap-3 sm:grid-cols-3 xl:grid-cols-1">
          <span className="hidden px-1 pt-2.5 text-label-sm-semibold text-surface-bold xl:block">Needs attention</span>
          <AttentionTile
            href={analyst ? '/reports?status=draft' : '/reports?status=submitted'}
            icon={IconReview}
            tone="info"
            label={analyst ? 'Your drafts' : 'Awaiting verification'}
            value={analyst ? drafts.length : submitted.length}
            detail={analyst ? undefined : `${drafts.length} in draft`}
          />
          <AttentionTile href="/alerts" icon={IconWarning} tone="warning" label="Unresolved alerts" value={open.length} detail={unacknowledged ? `${unacknowledged} not acknowledged` : 'all acknowledged'} />
          <AttentionTile href="/milestones" icon={IconHourglass} tone="negative" label="Late milestones" value={overdue.length} />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <Card
            title={analyst ? 'Your drafts' : 'Ready for you to verify'}
            count={mine.length}
            actions={<a href={analyst ? '/reports?status=draft' : '/reports?status=submitted'} className={MORE}>View all</a>}
            padded={false}
          >
            <ReportList items={mine} empty={analyst ? 'No drafts in progress.' : 'Nothing waiting that you can verify.'} />
          </Card>
          {overdue.length > 0 ? (
            <Card title="Late milestones" count={overdue.length} actions={<a href="/milestones" className={MORE}>View all</a>} padded={false}>
              <MilestoneList items={overdue} />
            </Card>
          ) : null}
        </div>
        <div className="flex flex-col gap-6">
          <Card title="Unresolved alerts" count={open.length} actions={<a href="/alerts" className={MORE}>View all</a>} padded={false}>
            <AlertList items={open} />
          </Card>
          <Card title="Recent activity" actions={<a href="/activity" className={MORE}>View all</a>} padded={false}>
            <ActivityList items={activity} />
          </Card>
        </div>
      </div>
    </>
  );
}

// ── transactions ─────────────────────────────────────────────────────────────────────────────────

export async function TransactionsScreen({ portal }: { portal: PortalId }) {
  const { data } = await requireMember(portal);
  const txs = await data.transactions();
  return (
    <>
      <PageHeading title="Transactions" />
      <ListPanel label="Transactions" toolbar={<ListCount n={txs.length} word="transaction" />}>
        <TransactionList items={txs} show={portal === 'investor' ? 'investor' : portal === 'investee' ? 'investee' : 'both'} />
      </ListPanel>
    </>
  );
}

const TX_TABS = ['overview', 'reports', 'repayments', 'milestones', 'activity'] as const;
type TxTab = (typeof TX_TABS)[number];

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
  const canRecordRepayment = admin && can(viewer, 'recordRepayment') && active && Boolean(actions.recordRepayment);
  const base = `/transactions/${id}`;
  const back = tab === 'overview' ? base : `${base}?tab=${tab}`;
  const openAlerts = alerts.filter((a) => a.status !== 'resolved');
  const counterparty = portal === 'investor' ? tx.investee.name : portal === 'investee' ? tx.investor.name : `${tx.investor.name} → ${tx.investee.name}`;

  return (
    <>
      <PageCrumb label={tx.reference} />
      <RecordHeader
        chips={
          <>
            <IdChip label="Reference" value={tx.reference} action={<CopyButton value={tx.reference} label="Copy reference" />} />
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
            { label: 'Capital deployed', value: <MoneyText amount={tx.capitalDeployed} currency={tx.currency} size="md" compact /> },
            { label: 'Repaid', value: <MoneyText amount={tx.principalRepaid} currency={tx.currency} size="md" compact />, detail: `${repaidPct(tx.principalRepaid, tx.capitalDeployed)} %` },
            {
              label: 'Verified procured',
              value: tx.verified ? `${tx.verified.procuredVolume} t` : '—',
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
            <Card title="Recommendations" count={recs.filter((r) => r.status === 'open').length} padded={false}>
                <RecommendationList
                  items={recs}
                  action={
                    admin && can(viewer, 'completeRecommendation') && actions.completeRecommendation
                      ? (r) => <CompleteRecommendation id={r.id} back={back} action={actions.completeRecommendation!} />
                      : undefined
                  }
                />
                {admin && can(viewer, 'addRecommendation') && active && actions.addRecommendation ? <AddRecommendation txId={id} back={back} action={actions.addRecommendation} /> : null}
              </Card>
            <Card title="Terms">
                <TransactionFacts tx={tx} />
              </Card>
          </>
        ) : null}

        {tab === 'reports' ? (
          <ListPanel>
            <ReportList items={reports} empty={admin ? 'No reports yet. Start one with “New report”.' : 'Reports appear here once Prudent publishes them.'} />
          </ListPanel>
        ) : null}

        {tab === 'repayments' ? (
          <>
            <ListPanel>
              <RepaymentTable items={tx.repayments} />
            </ListPanel>
            {canRecordRepayment && actions.recordRepayment ? <RecordRepayment tx={tx} back={back} action={actions.recordRepayment} /> : null}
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

function RecordRepayment({ tx, back, action }: { tx: TransactionDetail; back: string; action: ActionFn }) {
  return (
    <section id="record" className="scroll-mt-6">
      <Card
        title="Record a repayment"
        description={
          <>
            <MoneyText amount={tx.outstandingPrincipal} currency={tx.currency} size="xs" /> is outstanding. A repayment recorded in error is reversed, never edited.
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
function CompleteRecommendation({ id, back, action }: { id: string; back: string; action: ActionFn }) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-label-xs-medium text-surface-bold underline underline-offset-4 hover:text-brand-bold">Mark done</summary>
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

function AddRecommendation({ txId, back, action }: { txId: string; back: string; action: ActionFn }) {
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
        <TextAreaField label="Detail" name="detail" rows={3} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField label="Priority" name="priority" defaultValue="medium" options={[{ value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} />
          <SelectField label="For" name="responsible" defaultValue="investee" options={[{ value: 'investee', label: 'The investee' }, { value: 'prudent', label: 'Prudent' }, { value: 'investor', label: 'The investor' }]} />
        </div>
        <div>
          <Button type="submit">Record recommendation</Button>
        </div>
      </form>
    </details>
  );
}

// ── reports ──────────────────────────────────────────────────────────────────────────────────────

const REPORT_FILTERS: { value?: ReportStatusValue; label: string }[] = [
  { label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'Awaiting verification' },
  { value: 'published', label: 'Published' },
];

export async function ReportsScreen({ portal, searchParams }: { portal: PortalId; searchParams: SearchParams }) {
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
              <Filters base="/reports" current={status} items={REPORT_FILTERS.map((t) => ({ ...t, count: t.value ? all.filter((r) => r.status === t.value).length : all.length }))} />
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
          <p className="text-body-sm-normal text-surface-subtle">Submitting locks the report until a verifier publishes it or sends it back.</p>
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
          <p className="text-body-sm-normal text-surface-subtle">A verifier will publish it or send it back with remarks.</p>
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
              <p className="text-label-xs-normal text-surface-subtle">The investor and investee see it as soon as it is published.</p>
            </form>
            <details className="border-t border-surface-faint pt-4">
              <summary className="cursor-pointer list-none text-label-sm-medium text-surface-subtle hover:text-surface-bold">Send back to the author instead</summary>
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
            <IdChip label="Report" value={report.reference} action={<CopyButton value={report.reference} label="Copy report reference" />} />
            {report.revision > 1 ? <StatusPill tone="neutral">{`Revision ${report.revision}`}</StatusPill> : null}
            <ReportStatusPill status={report.status} />
            {report.issuesFound === true ? <StatusPill tone="warning">Issues found</StatusPill> : null}
          </>
        }
        title={`${report.transaction.investee}, ${report.transaction.commodity.toLowerCase()}`}
        meta={
          <>
            Site visit {formatDate(report.visitDate)} by {report.author} · <TextLink href={`/transactions/${report.transaction.id}`}>{report.transaction.reference}</TextLink>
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

export async function NewReportScreen({ searchParams, actions }: { searchParams: SearchParams; actions: PortalActions }) {
  const q = await searchParams;
  const { data, viewer } = await requireMember('admin');
  const txs = (await data.transactions()).filter((t) => t.status === 'active');
  const chosen = one(q.transactionId);
  const heading = (
    <>
      <PageCrumb label="New report" />
      <PageHeading title="New monitoring report" description="A draft is seen by Prudent only, until a verifier who did not work on it publishes it." />
    </>
  );
  if (!can(viewer, 'draftReport'))
    return (
      <>
        {heading}
        <Card>
          <EmptyState title="Verifiers don’t draft reports" description="An analyst or administrator drafts it; a verifier who did not work on it publishes it." />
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
            <input type="hidden" name="back" value={`/reports/new${chosen ? `?transactionId=${chosen}` : ''}`} />
            <SelectField
              label="Transaction"
              name="transactionId"
              defaultValue={chosen}
              required
              placeholder="Choose a transaction"
              options={txs.map((t) => ({ value: t.id, label: `${t.reference} · ${t.investee.name}, ${t.commodity.toLowerCase()}` }))}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <TextField label="Site visit" name="visitDate" type="date" defaultValue={DEMO_TODAY} required />
              <TextField label="Procured to date (t)" name="procuredVolume" type="number" step="0.001" min="0" required />
              <TextField label="Stock on hand (t)" name="stockOnHand" type="number" step="0.001" min="0" required />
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

const ALERT_FILTERS: { value?: AlertStatusValue; label: string }[] = [
  { label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'resolved', label: 'Resolved' },
];

export async function AlertsScreen({ portal, searchParams }: { portal: PortalId; searchParams: SearchParams }) {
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
        toolbar={<Filters base="/alerts" current={status} items={ALERT_FILTERS.map((t) => ({ ...t, count: t.value ? all.filter((a) => a.status === t.value).length : all.length }))} />}
      >
        <AlertList items={items} linked={portal === 'admin'} />
      </ListPanel>
    </>
  );
}

export async function AlertScreen({ params, searchParams, actions }: { params: IdParams; searchParams: SearchParams; actions: PortalActions }) {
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
            <IdChip label="Transaction" value={<TextLink href={`/transactions/${a.transaction.id}`}>{a.transaction.reference}</TextLink>} />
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
                      <span className="text-label-xs-normal text-surface-subtle">{o.report ? <Ref className="text-surface-subtle">{o.report}</Ref> : 'Market data check'}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </Card>
          <Card title="History">
              <SummaryList
                columns={1}
                items={[
                  { label: 'Acknowledged', value: a.acknowledged ? `${a.acknowledged.by}, ${formatDate(a.acknowledged.on)}${a.acknowledged.note ? `: ${a.acknowledged.note}` : ''}` : 'Not yet' },
                  { label: 'Resolved', value: a.resolved ? `${a.resolved.by}, ${formatDate(a.resolved.on)}: ${a.resolved.note}` : 'Not yet' },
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
                <TextAreaField id="resolve-note" label="How it was resolved" name="note" rows={3} placeholder="e.g. PMR-2026-0007 verifies 98 t" required />
                <Button type="submit" fullWidth>
                  Resolve
                </Button>
              </form>
              {a.status === 'open' ? (
                <details className="mt-4 border-t border-surface-faint pt-4">
                  <summary className="cursor-pointer list-none text-label-sm-medium text-surface-subtle hover:text-surface-bold">Acknowledge it for now</summary>
                  <form action={actions.acknowledgeAlert} className="mt-3 flex flex-col gap-3">
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="back" value={back} />
                    <TextAreaField id="acknowledge-note" label="What you are doing about it" name="note" rows={3} />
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

export async function MilestonesScreen({ portal }: { portal: PortalId }) {
  const { data } = await requireMember(portal);
  const items = await data.milestones();
  const groups = [
    { title: 'Late', items: items.filter((m) => m.status === 'overdue') },
    { title: 'Coming up', items: items.filter((m) => m.status === 'upcoming') },
    { title: 'Achieved', items: items.filter((m) => m.status === 'achieved') },
  ].filter((g) => g.items.length > 0);
  return (
    <>
      <PageHeading title="Milestones" description="Progress counts only verified facts: published reports and recorded repayments." />
      {groups.length === 0 ? (
        <Card>
          <EmptyState title="No milestones" />
        </Card>
      ) : (
        groups.map((g) => (
          <Card key={g.title} title={g.title} count={g.items.length} padded={false}>
              <MilestoneList items={g.items} />
            </Card>
        ))
      )}
    </>
  );
}

export async function ActivityScreen({ portal }: { portal: PortalId }) {
  const { data } = await requireMember(portal);
  const items = await data.activity({ limit: 100 });
  return (
    <>
      <PageHeading title="Activity" />
      <ListPanel label="Activity" toolbar={<ListCount n={items.length} word="event" />}>
        <ActivityList items={items} />
      </ListPanel>
    </>
  );
}

export async function OrganizationsScreen() {
  const { data } = await requireMember('admin');
  const orgs = (await data.organizations()).filter((o) => o.type !== 'prudent');
  const group = (type: 'investor' | 'investee', title: string) => {
    const list = orgs.filter((o) => o.type === type);
    return (
      <Card title={title} count={list.length} padded={false}>
          <ul className="flex flex-col divide-y divide-surface-faint">
            {list.map((o) => (
              <li key={o.id}>
                <a
                  href={`/organizations/${o.id}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5 outline-none hover:bg-surface-flat-hover focus-visible:bg-surface-flat-hover"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-label-base-medium text-surface-bold">{o.name}</span>
                    <span className="truncate text-body-sm-normal text-surface-subtle">
                      {o.cacNumber ? <Ref className="text-surface-subtle">{o.cacNumber}</Ref> : 'No CAC number'} · {o.contact.address}
                    </span>
                  </span>
                  <span className="flex items-center gap-4">
                    {o.status !== 'active' ? <StatusPill tone="negative">{o.status[0]!.toUpperCase() + o.status.slice(1)}</StatusPill> : null}
                    {o.verified ? <StatusPill tone="success">Verified</StatusPill> : <StatusPill tone="warning">Not verified</StatusPill>}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Card>
    );
  };
  return (
    <>
      <PageHeading title="Organisations" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {group('investor', 'Investors')}
        {group('investee', 'Investees')}
      </div>
    </>
  );
}

export async function OrganizationScreen({
  portal,
  params,
  searchParams,
  actions = {},
}: {
  portal: PortalId;
  params?: IdParams;
  searchParams: SearchParams;
  actions?: PortalActions;
}) {
  const { data, viewer } = await requireMember(portal);
  const id = params ? (await params).id : viewer.organizationId;
  const org = await data.organization(id);
  if (!org) notFound();
  const people = await data.people(org.id);
  const own = org.id === viewer.organizationId;
  return (
    <>
      {portal === 'admin' ? <PageCrumb label={org.name} /> : null}
      <RecordHeader
        chips={
          <>
            {org.cacNumber ? <IdChip label="CAC" value={org.cacNumber} action={<CopyButton value={org.cacNumber} label="Copy CAC number" />} /> : null}
            <StatusPill tone="neutral" icon={false}>
              {org.type === 'investee' ? 'Investee' : 'Investor'}
            </StatusPill>
            {org.verified ? <StatusPill tone="success">Verified with CAC</StatusPill> : <StatusPill tone="warning">Not verified</StatusPill>}
          </>
        }
        title={org.name}
        meta={org.contact.address}
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          <Card title="Contact details">
              {own && actions.updateContact ? (
                <form action={actions.updateContact} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <input type="hidden" name="back" value="/organization" />
                  <TextField label="Email" name="email" type="email" defaultValue={org.contact.email} required />
                  <TextField label="Phone" name="phone" defaultValue={org.contact.phone} required />
                  <TextField label="Address" name="address" defaultValue={org.contact.address} required className="sm:col-span-2" />
                  <div className="sm:col-span-2">
                    <Button type="submit">Save contact details</Button>
                  </div>
                </form>
              ) : (
                <SummaryList
                  columns={2}
                  items={[
                    { label: 'Email', value: org.contact.email },
                    { label: 'Phone', value: org.contact.phone },
                    { label: 'Address', value: org.contact.address },
                  ]}
                />
              )}
            </Card>
          <Card title="People" count={people.length} padded={false}>
              <ul className="flex flex-col divide-y divide-surface-faint">
                {people.map((p) => (
                  <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5">
                    <span className="flex min-w-0 flex-col">
                      <span className="text-label-base-medium text-surface-bold">{p.name}</span>
                      <span className="truncate text-body-sm-normal text-surface-subtle">
                        {p.email} · {roleLabel(p.role)}
                      </span>
                    </span>
                    {p.status === 'active' ? (
                      <StatusPill tone="success">Active</StatusPill>
                    ) : (
                      <StatusPill tone="warning">{p.status[0]!.toUpperCase() + p.status.slice(1)}</StatusPill>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
        </div>
        <aside className="flex flex-col gap-3">
          <Card title="Registration">
            <SummaryList
              columns={1}
              items={[
                { label: 'CAC number', value: org.cacNumber ? <Ref>{org.cacNumber}</Ref> : '—' },
                { label: 'Checked against the register', value: org.verified ? `${formatDate(org.verified.on)}, ${org.verified.by}` : 'Not yet' },
              ]}
            />
          </Card>
          {own ? <p className="px-1 text-label-xs-normal text-surface-subtle">Legal details are changed by Prudent. Contact details are yours to keep current.</p> : null}
        </aside>
      </div>
    </>
  );
}
