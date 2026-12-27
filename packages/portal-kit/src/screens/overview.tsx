import {
  ButtonLink,
  Card,
  cx,
  IconHourglass,
  IconLightbulb,
  IconMilestones,
  IconPlus,
  IconPublished,
  IconReview,
  IconWarning,
  PageHeading,
} from '@ark-prudent/ui';
import { can, workedOn } from '../auth/permissions.js';
import { today } from '../lib/today.js';
import { roleLabel } from '../lib/roles.js';
import { needsAttention } from '../data/types.js';
import { requireMember } from '../server/member.js';
import { formatDate, type SearchParams } from '../views/format.js';
import { ActivityList, AlertList, MilestoneList, RecommendationList, ReportList } from '../views/lists.js';
import { AttentionTile, BookPanel } from '../views/overview.js';
import { ActionMessages } from '../views/primitives.js';
import { firstName, MORE } from './shared.js';

export async function InvestorOverview({ searchParams }: { searchParams: SearchParams }) {
  const { me, data } = await requireMember('investor');
  const [p, txs, alerts, activity, milestones, published] = await Promise.all([
    data.portfolio(),
    data.transactions(),
    data.alerts(),
    data.activity({ limit: 6 }),
    data.milestones(),
    data.reports({ status: 'published' }),
  ]);
  const overdue = milestones.filter((m) => m.status === 'overdue');
  const open = alerts.filter(needsAttention);
  const attention = open.length + overdue.length;
  const latest = published[0];
  return (
    <>
      <PageHeading
        visible
        title={`Welcome back, ${firstName(me.user.displayName)}`}
        description={`${me.organization.name} · ${formatDate(today())}`}
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <BookPanel portfolio={p} transactions={txs} title="Your book" lead="Outstanding exposure" />
        <div className="grid grid-cols-1 content-start gap-3 sm:grid-cols-3 xl:grid-cols-1">
          <span className="hidden px-1 pt-2.5 text-label-sm-semibold text-surface-bold xl:block">
            At a glance
          </span>
          <AttentionTile
            href="/alerts"
            icon={IconWarning}
            tone="warning"
            label="Unresolved alerts"
            value={open.length}
            detail={open.length ? 'Prudent is on it' : 'nothing unresolved'}
          />
          <AttentionTile
            href="#needs-attention"
            icon={IconHourglass}
            tone="negative"
            label="Late milestones"
            value={overdue.length}
          />
          <AttentionTile
            href={latest ? `/reports/${latest.id}` : '/reports'}
            icon={IconPublished}
            tone="brand"
            label="Verified reports"
            value={published.length}
            detail={latest ? `latest ${formatDate(latest.publishedOn ?? latest.draftedOn)}` : undefined}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Card id="needs-attention" title="Needs attention" count={attention} padded={false}>
          {attention === 0 ? (
            <AlertList items={[]} empty="No unresolved alerts and no late milestones." />
          ) : (
            <>
              {open.length > 0 ? <AlertList items={open} linked={false} /> : null}
              {overdue.length > 0 ? (
                <div className={cx(open.length > 0 && 'border-t border-surface-faint')}>
                  <MilestoneList items={overdue} />
                </div>
              ) : null}
            </>
          )}
        </Card>
        <Card
          title="Recent activity"
          actions={
            <a href="/activity" className={MORE}>
              View all
            </a>
          }
          padded={false}
        >
          <ActivityList items={activity} />
        </Card>
      </div>
    </>
  );
}

export async function InvesteeOverview({ searchParams }: { searchParams: SearchParams }) {
  const { me, data } = await requireMember('investee');
  const [p, txs, milestones, recs] = await Promise.all([
    data.portfolio(),
    data.transactions(),
    data.milestones(),
    data.recommendations(),
  ]);
  const forUs = recs.filter((r) => r.responsible === 'investee' && r.status === 'open');
  const next = milestones.filter((m) => m.status !== 'achieved' && m.status !== 'cancelled');
  const overdue = next.filter((m) => m.status === 'overdue');
  const upcoming = next.filter((m) => m.status === 'upcoming').sort((a, b) => a.daysToDue - b.daysToDue);
  const soonest = upcoming[0];
  const nextMaturity = txs
    .filter((t) => t.status === 'active')
    .map((t) => t.maturityDate)
    .sort()[0];
  return (
    <>
      <PageHeading
        visible
        title={`Welcome back, ${firstName(me.user.displayName)}`}
        description={`${me.organization.name} · ${formatDate(today())}`}
      />
      <ActionMessages searchParams={searchParams} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <BookPanel
          portfolio={p}
          transactions={txs}
          title="Your financing"
          lead={
            nextMaturity
              ? `Principal still to repay · next maturity ${formatDate(nextMaturity)}`
              : 'Principal still to repay'
          }
          deployed="Received"
          counterparty="investor"
        />
        <div className="grid grid-cols-1 content-start gap-3 sm:grid-cols-3 xl:grid-cols-1">
          <span className="hidden px-1 pt-2.5 text-label-sm-semibold text-surface-bold xl:block">
            Your next steps
          </span>
          <AttentionTile
            href="#asked"
            icon={IconLightbulb}
            tone="warning"
            label="Asked of you"
            value={forUs.length}
            detail={forUs.length ? 'open recommendations' : 'nothing open'}
          />
          <AttentionTile
            href="/milestones"
            icon={IconHourglass}
            tone="negative"
            label="Late milestones"
            value={overdue.length}
          />
          <AttentionTile
            href="/milestones"
            icon={IconMilestones}
            tone="brand"
            label="Coming up"
            value={upcoming.length}
            detail={
              soonest
                ? soonest.daysToDue === 0
                  ? 'next due today'
                  : `next in ${soonest.daysToDue} day${soonest.daysToDue === 1 ? '' : 's'}`
                : undefined
            }
          />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Card
          title="Milestones"
          count={next.length}
          actions={
            <a href="/milestones" className={MORE}>
              View all
            </a>
          }
          padded={false}
        >
          <MilestoneList items={next} />
        </Card>
        <Card
          id="asked"
          title="Asked of you"
          count={forUs.length}
          actions={
            <a href="/recommendations" className={MORE}>
              Respond
            </a>
          }
          padded={false}
        >
          <RecommendationList items={forUs} showTransaction />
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
  const open = alerts.filter(needsAttention);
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
        description={`${roleLabel(me.role)} · ${formatDate(today())}`}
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
          <span className="hidden px-1 pt-2.5 text-label-sm-semibold text-surface-bold xl:block">
            Needs attention
          </span>
          <AttentionTile
            href={analyst ? '/reports?status=draft' : '/reports?status=submitted'}
            icon={IconReview}
            tone="info"
            label={analyst ? 'Your drafts' : 'Awaiting verification'}
            value={analyst ? drafts.length : submitted.length}
            detail={analyst ? undefined : `${drafts.length} in draft`}
          />
          <AttentionTile
            href="/alerts"
            icon={IconWarning}
            tone="warning"
            label="Unresolved alerts"
            value={open.length}
            detail={unacknowledged ? `${unacknowledged} not acknowledged` : 'all acknowledged'}
          />
          <AttentionTile
            href="/milestones"
            icon={IconHourglass}
            tone="negative"
            label="Late milestones"
            value={overdue.length}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <Card
            title={analyst ? 'Your drafts' : 'Ready for you to verify'}
            count={mine.length}
            actions={
              <a href={analyst ? '/reports?status=draft' : '/reports?status=submitted'} className={MORE}>
                View all
              </a>
            }
            padded={false}
          >
            <ReportList
              items={mine}
              empty={analyst ? 'No drafts in progress.' : 'Nothing waiting that you can verify.'}
            />
          </Card>
          {overdue.length > 0 ? (
            <Card
              title="Late milestones"
              count={overdue.length}
              actions={
                <a href="/milestones" className={MORE}>
                  View all
                </a>
              }
              padded={false}
            >
              <MilestoneList items={overdue} />
            </Card>
          ) : null}
        </div>
        <div className="flex flex-col gap-6">
          <Card
            title="Unresolved alerts"
            count={open.length}
            actions={
              <a href="/alerts" className={MORE}>
                View all
              </a>
            }
            padded={false}
          >
            <AlertList items={open} />
          </Card>
          <Card
            title="Recent activity"
            actions={
              <a href="/activity" className={MORE}>
                View all
              </a>
            }
            padded={false}
          >
            <ActivityList items={activity} />
          </Card>
        </div>
      </div>
    </>
  );
}

// ── transactions ─────────────────────────────────────────────────────────────────────────────────
