import {
  cx,
  EmptyState,
  IconActivity,
  IconAlerts,
  IconCheckCircle,
  IconCoins,
  IconLightbulb,
  IconMilestones,
  IconPublished,
  IconReports,
  IconReview,
  IconTile,
  IconWarning,
  MoneyText,
  StatusText,
  Table,
  Td,
  Th,
  type Icon,
  type TileTone,
  type Tone,
} from '@ark-prudent/ui';
import type { ReactNode } from 'react';
import {
  needsAttention,
  type ActivityView,
  type AlertView,
  type MilestoneView,
  type RecommendationView,
  type RepaymentView,
  type ReportView,
  type TransactionSummary,
} from '../data/types.js';
import { formatDate, pctOf, shortDate } from './format.js';
import { ProgressBar, Ref, RowLink } from './primitives.js';
import { ALERT, ReportStatusText } from './status.js';
import { FOCUS } from './styles.js';

/** Transactions as a table on wide screens and as rows on a phone, where columns would squeeze. */
export function TransactionList({
  items,
  show,
}: {
  items: TransactionSummary[];
  show: 'investor' | 'investee' | 'both';
}) {
  if (items.length === 0)
    return (
      <EmptyState
        title="No transactions yet"
        description="A transaction appears here once Prudent records it."
      />
    );
  const party = (t: TransactionSummary) =>
    show === 'investor'
      ? t.investee.name
      : show === 'investee'
        ? t.investor.name
        : `${t.investor.name} → ${t.investee.name}`;
  return (
    <>
      <div className="hidden md:block">
        <Table caption="Transactions">
          <thead>
            <tr>
              <Th>Transaction</Th>
              <Th>Repaid</Th>
              <Th>Matures</Th>
              <Th>Status</Th>
              <Th align="right">Outstanding</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((t) => {
              const paid = pctOf(t.principalRepaid, t.capitalDeployed);
              return (
                <tr key={t.id} className="relative transition-colors hover:bg-surface-flat-hover">
                  <Td>
                    <a
                      href={`/transactions/${t.id}`}
                      className={cx(
                        'flex flex-col gap-0.5 after:absolute after:inset-0',
                        FOCUS,
                        'rounded-sm',
                      )}
                    >
                      <Ref>{t.reference}</Ref>
                      <span className="text-body-sm-normal text-surface-subtle">
                        {t.commodity} · {party(t)}
                      </span>
                    </a>
                  </Td>
                  <Td className="w-40">
                    <span className="flex flex-col gap-1.5 pt-1">
                      <ProgressBar pct={paid} thin label={`${paid}% repaid`} />
                      <span className="text-label-xs-normal text-surface-subtle tabular-nums">
                        {paid}% of{' '}
                        <MoneyText amount={t.capitalDeployed} currency={t.currency} size="xs" compact />
                      </span>
                    </span>
                  </Td>
                  <Td className="text-surface-subtle whitespace-nowrap">{formatDate(t.maturityDate)}</Td>
                  <Td>
                    {t.unresolvedAlerts > 0 ? (
                      <StatusText tone="negative">{`${t.unresolvedAlerts} unresolved alert${t.unresolvedAlerts > 1 ? 's' : ''}`}</StatusText>
                    ) : t.status === 'active' ? (
                      <StatusText tone="success">On track</StatusText>
                    ) : (
                      <StatusText tone="neutral">Closed</StatusText>
                    )}
                  </Td>
                  <Td align="right">
                    <MoneyText
                      amount={t.outstandingPrincipal}
                      currency={t.currency}
                      size="sm"
                      className="font-medium"
                    />
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
      <ul className="flex flex-col divide-y divide-surface-faint md:hidden">
        {items.map((t) => (
          <li key={t.id}>
            <RowLink href={`/transactions/${t.id}`} className="flex flex-col gap-1 px-4 py-3.5">
              <span className="flex items-center justify-between gap-2">
                <Ref>{t.reference}</Ref>
                <MoneyText
                  amount={t.outstandingPrincipal}
                  currency={t.currency}
                  size="sm"
                  compact
                  className="font-medium"
                />
              </span>
              <span className="flex items-center justify-between gap-2 text-body-sm-normal text-surface-subtle">
                <span className="truncate">
                  {t.commodity} · {party(t)}
                </span>
                {t.unresolvedAlerts > 0 ? (
                  <StatusText tone="negative">{`${t.unresolvedAlerts} alert${t.unresolvedAlerts > 1 ? 's' : ''}`}</StatusText>
                ) : null}
              </span>
            </RowLink>
          </li>
        ))}
      </ul>
    </>
  );
}

export const REPORT_TILE: Record<ReportView['status'], [Icon, TileTone]> = {
  draft: [IconReports, 'neutral'],
  submitted: [IconReview, 'info'],
  published: [IconPublished, 'brand'],
  superseded: [IconReports, 'neutral'],
};

export function ReportList({ items, empty }: { items: ReportView[]; empty?: string }) {
  if (items.length === 0)
    return (
      <EmptyState title="No reports" description={empty ?? 'Published monitoring reports appear here.'} />
    );
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((r) => {
        const [icon, tone] = REPORT_TILE[r.status];
        return (
          <li key={r.id}>
            <RowLink href={`/reports/${r.id}`} className="flex items-center gap-3.5 px-4 py-3">
              <IconTile
                icon={icon}
                tone={r.status === 'published' && r.issuesFound === true ? 'warning' : tone}
              />
              <span className="grid min-w-0 flex-1 grid-cols-1 gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-baseline gap-2">
                    <Ref>{r.reference}</Ref>
                    {r.revision > 1 ? (
                      <span className="text-label-xs-normal text-surface-subtle">rev. {r.revision}</span>
                    ) : null}
                  </span>
                  <span className="truncate text-body-sm-normal text-surface-subtle">
                    {r.transaction.investee}, {r.transaction.commodity.toLowerCase()} · visited{' '}
                    {shortDate(r.visitDates[r.visitDates.length - 1]!)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {r.issuesFound === true ? <StatusText tone="warning">Issues found</StatusText> : null}
                  <ReportStatusText status={r.status} />
                </span>
              </span>
            </RowLink>
          </li>
        );
      })}
    </ul>
  );
}

export const SEVERITY_TILE: Record<AlertView['severity'], TileTone> = {
  high: 'negative',
  medium: 'warning',
};

export function AlertList({
  items,
  linked = true,
  empty,
}: {
  items: AlertView[];
  linked?: boolean;
  empty?: string;
}) {
  if (items.length === 0)
    return <EmptyState title="No alerts" description={empty ?? 'Nothing needs attention.'} />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((a) => {
        // Resolved, or back within threshold: shown calm, with a tick.
        const resolved = !needsAttention(a);
        const body = (
          <span className="flex items-center gap-3.5 px-4 py-3">
            <IconTile
              icon={resolved ? IconCheckCircle : IconWarning}
              tone={resolved ? 'success' : SEVERITY_TILE[a.severity]}
            />
            <span className="grid min-w-0 flex-1 grid-cols-1 gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span
                  className={cx(
                    'truncate text-label-base-medium',
                    resolved ? 'text-surface-subtle' : 'text-surface-bold',
                  )}
                >
                  {a.title}
                </span>
                <span className="truncate text-body-sm-normal text-surface-subtle">
                  <Ref className="text-surface-subtle">{a.transaction.reference}</Ref> · {a.severity} · raised{' '}
                  {formatDate(a.raisedOn)}
                  {a.observations.length > 1 ? ` · seen ${a.observations.length} times` : ''}
                </span>
              </span>
              <span className="flex shrink-0 items-center">
                <StatusText tone={ALERT[a.status][0]}>{ALERT[a.status][1]}</StatusText>
              </span>
            </span>
          </span>
        );
        return <li key={a.id}>{linked ? <RowLink href={`/alerts/${a.id}`}>{body}</RowLink> : body}</li>;
      })}
    </ul>
  );
}

export function dueText(m: MilestoneView): string {
  if (m.status === 'achieved') return `Achieved · due ${shortDate(m.dueDate)}`;
  if (m.status === 'overdue') return `${-m.daysToDue} day${m.daysToDue === -1 ? '' : 's'} late`;
  if (m.status === 'upcoming')
    return m.daysToDue === 0 ? 'Due today' : `Due in ${m.daysToDue} day${m.daysToDue === 1 ? '' : 's'}`;
  return 'Cancelled';
}

export const MILESTONE_TONE: Record<MilestoneView['status'], TileTone> = {
  overdue: 'negative',
  achieved: 'success',
  upcoming: 'brand',
  cancelled: 'neutral',
};

export function MilestoneList({
  items,
  showTransaction = true,
  linked = true,
}: {
  items: MilestoneView[];
  showTransaction?: boolean;
  /** Each row opens the milestone's page. */
  linked?: boolean;
}) {
  if (items.length === 0)
    return <EmptyState title="No milestones" description="Milestones agreed on a transaction appear here." />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((m) => {
        const tone = MILESTONE_TONE[m.status];
        const row = (
          <span className="flex items-center gap-3.5 px-4 py-3">
            <IconTile icon={m.status === 'achieved' ? IconCheckCircle : IconMilestones} tone={tone} />
            <span className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center sm:gap-6">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-label-base-medium text-surface-bold">{m.title}</span>
                <span className="truncate text-body-sm-normal text-surface-subtle">
                  {m.kind === 'activity' ? m.progress : `${m.progress} of ${m.target}`}
                  {showTransaction ? (
                    <>
                      {' · '}
                      <Ref className="text-surface-subtle">{m.transaction.reference}</Ref>
                    </>
                  ) : null}
                </span>
              </span>
              <span className="flex flex-col gap-1.5">
                <span className="flex items-baseline justify-between gap-2">
                  <span
                    className={cx(
                      'text-label-xs-medium',
                      m.status === 'overdue'
                        ? 'text-negative-bold'
                        : m.status === 'achieved'
                          ? 'text-success-bold'
                          : 'text-surface-subtle',
                    )}
                  >
                    {dueText(m)}
                  </span>
                  <span className="text-label-xs-medium text-surface-bold tabular-nums">
                    {m.progressPct}%
                  </span>
                </span>
                <ProgressBar
                  pct={m.progressPct}
                  tone={m.status === 'achieved' ? 'success' : m.status === 'overdue' ? 'negative' : 'brand'}
                  label={`${m.title}: ${m.progressPct}%`}
                />
              </span>
            </span>
          </span>
        );
        return <li key={m.id}>{linked ? <RowLink href={`/milestones/${m.id}`}>{row}</RowLink> : row}</li>;
      })}
    </ul>
  );
}

export const PARTY: Record<RecommendationView['responsible'], string> = {
  investee: 'the investee',
  prudent: 'Prudent',
  investor: 'the investor',
};

export const PRIORITY: Record<RecommendationView['priority'], Tone> = {
  high: 'negative',
  medium: 'warning',
  low: 'neutral',
};

export const PRIORITY_TILE: Record<RecommendationView['priority'], TileTone> = {
  high: 'negative',
  medium: 'warning',
  low: 'neutral',
};

export function RecommendationList({
  items,
  action,
  showTransaction = false,
  empty,
}: {
  items: RecommendationView[];
  action?: (r: RecommendationView) => ReactNode;
  /** In a book-wide list, which transaction each is on. */
  showTransaction?: boolean;
  empty?: string;
}) {
  if (items.length === 0)
    return (
      <EmptyState
        title="No recommendations"
        description={empty ?? "What Prudent's monitoring asks for appears here."}
      />
    );
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((r) => {
        // Done or withdrawn: closed either way, so no priority and no action.
        const done = r.status !== 'open';
        return (
          <li key={r.id} className="flex items-start gap-3.5 px-4 py-3">
            <IconTile
              icon={done ? IconCheckCircle : IconLightbulb}
              tone={done ? 'success' : PRIORITY_TILE[r.priority]}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-start justify-between gap-4">
                <span
                  className={cx(
                    'text-label-base-medium',
                    done ? 'text-surface-subtle line-through' : 'text-surface-bold',
                  )}
                >
                  {r.title}
                </span>
                {r.status === 'done' ? (
                  <StatusText tone="success">Done</StatusText>
                ) : r.status === 'withdrawn' ? (
                  <StatusText tone="neutral">Withdrawn</StatusText>
                ) : r.overdue ? (
                  <StatusText tone="negative">Overdue</StatusText>
                ) : (
                  <StatusText
                    tone={PRIORITY[r.priority]}
                  >{`${r.priority[0]!.toUpperCase()}${r.priority.slice(1)}`}</StatusText>
                )}
              </span>
              {r.detail && !done ? (
                <span className="text-body-sm-normal text-surface-subtle">{r.detail}</span>
              ) : null}
              {r.response ? (
                <span className="border-l-2 border-surface-faint pl-3 text-body-sm-normal text-surface-bold">
                  “{r.response.text}”
                  <span className="block text-label-xs-normal text-surface-subtle">
                    {r.response.by} responded, {shortDate(r.response.on)}
                  </span>
                </span>
              ) : null}
              {r.closed ? (
                <span className="text-label-xs-normal text-surface-subtle">
                  {r.status === 'done' ? 'Confirmed' : 'Withdrawn'} by {r.closed.by}, {shortDate(r.closed.on)}
                  : {r.closed.note}
                </span>
              ) : null}
              <span className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-label-xs-normal text-surface-subtle">
                <span>
                  {showTransaction ? (
                    <>
                      <Ref className="text-surface-subtle">{r.transaction.reference}</Ref> ·{' '}
                    </>
                  ) : null}
                  For {PARTY[r.responsible]}
                  {r.dueDate ? ` · due ${shortDate(r.dueDate)}` : ''} · {r.recordedBy},{' '}
                  {shortDate(r.recordedOn)}
                </span>
                {action && r.status === 'open' ? action(r) : null}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** What kind of event an activity line records, read from its wording: it picks the line's icon. */
export function activityKind(text: string): [Icon, TileTone] {
  const t = text.toLowerCase();
  if (t.includes('repayment')) return [IconCoins, 'success'];
  if (t.includes('resolved alert')) return [IconCheckCircle, 'success'];
  if (t.includes('alert')) return [IconAlerts, 'warning'];
  if (t.startsWith('published')) return [IconPublished, 'brand'];
  if (t.includes('submitted') || t.includes('returned')) return [IconReview, 'info'];
  if (t.includes('recommendation')) return [IconLightbulb, 'neutral'];
  if (t.includes('milestone')) return [IconMilestones, 'neutral'];
  if (t.includes('report')) return [IconReports, 'neutral'];
  return [IconActivity, 'neutral'];
}

/** What happened, grouped by day, newest first: a timeline, one icon per kind of event. */
export function ActivityList({
  items,
  showTransaction = true,
}: {
  items: ActivityView[];
  showTransaction?: boolean;
}) {
  if (items.length === 0) return <EmptyState title="No activity yet" />;
  const days: { day: string; items: ActivityView[] }[] = [];
  for (const a of items) {
    const day = a.on.slice(0, 10);
    const last = days[days.length - 1];
    if (last && last.day === day) last.items.push(a);
    else days.push({ day, items: [a] });
  }
  return (
    <div className="flex flex-col py-1">
      {days.map((d) => (
        <section key={d.day} className="flex flex-col px-4 pt-3 pb-1">
          <h3 className="pb-2 text-label-xs-medium text-surface-subtle">{formatDate(d.day)}</h3>
          <ol className="flex flex-col">
            {d.items.map((a, i) => {
              const [icon, tone] = activityKind(a.text);
              return (
                <li key={a.id} className="relative flex gap-3 pb-3">
                  {i < d.items.length - 1 ? (
                    <span aria-hidden className="absolute top-8 bottom-0.5 left-3.5 w-px bg-surface-subtle" />
                  ) : null}
                  <IconTile icon={icon} tone={tone} size="sm" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-body-sm-medium text-surface-bold">{a.text}</span>
                    <span className="text-label-xs-normal text-surface-subtle">
                      {a.actor}
                      {showTransaction && a.transaction ? (
                        <>
                          {' · '}
                          <Ref className="text-label-xs-normal text-surface-subtle">{a.transaction}</Ref>
                        </>
                      ) : null}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

// ── overview pieces ──────────────────────────────────────────────────────────────────────────────

export function RepaymentTable({
  items,
  action,
}: {
  items: RepaymentView[];
  /** A per-row control (an administrator's Reverse); a column appears only when given. */
  action?: (r: RepaymentView) => ReactNode;
}) {
  if (items.length === 0) return <EmptyState title="No repayments yet" />;
  return (
    <Table caption="Repayments">
      <thead>
        <tr>
          <Th>Received</Th>
          <Th>Reference</Th>
          <Th align="right">Amount</Th>
          {action ? <Th>{''}</Th> : null}
        </tr>
      </thead>
      <tbody>
        {items.map((r) => (
          <tr key={r.id}>
            <Td className="whitespace-nowrap">{formatDate(r.receivedOn)}</Td>
            <Td>
              <span className="flex flex-wrap items-center gap-3">
                <Ref>{r.reference}</Ref>
                {r.kind === 'reversal' ? <StatusText tone="warning">Reversal</StatusText> : null}
                {r.reversedBy ? <StatusText tone="neutral">Reversed by {r.reversedBy}</StatusText> : null}
              </span>
              {r.reversalReason ? (
                <span className="mt-1 block text-body-sm-normal text-surface-subtle">{r.reversalReason}</span>
              ) : null}
            </Td>
            <Td align="right">
              <MoneyText
                amount={r.kind === 'reversal' ? `-${r.amount}` : r.amount}
                currency="NGN"
                size="sm"
                className="font-medium"
              />
            </Td>
            {action ? <Td>{action(r)}</Td> : null}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

// ── one transaction ──────────────────────────────────────────────────────────────────────────────
