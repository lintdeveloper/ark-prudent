import {
  Card,
  EmptyState,
  IconActivity,
  IconAlerts,
  IconArrowRight,
  IconCheckCircle,
  IconCoins,
  IconLightbulb,
  IconMilestones,
  IconPublished,
  IconReports,
  IconReview,
  IconTile,
  IconWarning,
  Meter,
  type Icon,
  type TileTone,
  MoneyText,
  Notice,
  StatusPill,
  StatusText,
  SummaryList,
  Table,
  Td,
  Th,
  cx,
  type Tone,
} from '@ark-prudent/ui';
import type { ReactNode } from 'react';
import { ACTION_NOTICES, actionErrorMessage } from './action-messages.js';
import type {
  ActivityView,
  AlertView,
  MarketView,
  MilestoneView,
  RecommendationView,
  RepaymentView,
  ReportView,
  TransactionDetail,
  Portfolio,
  TransactionSummary,
} from './data/types.js';
import { pick } from './messages.js';

/**
 * The building blocks every portal's pages are made of. Read-only: what a person may DO is passed
 * in by the page (an `actions` slot), so the same transaction looks the same to Prudent, the
 * investor and the investee, and only the controls differ.
 *
 * House rules, so the screens read as one product rather than a stack of defaults:
 * - a state is the same outlined pill everywhere, in a record's heading and in a list row, and a
 *   negative or warning state carries an icon too, so it never rests on colour alone;
 * - references (TX-…, PMR-…, RCPT-…) are dark with tabular figures, and the whole row is the link;
 *   teal is for actions and the current place, not for every link;
 * - a list page is one panel (ListPanel) with its filters in a toolbar; a record opens with a tinted
 *   band (RecordHeader) carrying its identifiers, state, figures and tabs;
 * - summaries show money at a glance (₦130m, exact on hover); tables and records show it exact;
 * - a panel (Card) wraps a list, a table or a form, never a single sentence.
 */

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "26 Dec 2026", from an ISO date, without the server's timezone shifting the day. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** "26 Dec", for dates inside the current year's lists. */
function shortDate(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-brand';

/** An inline link inside text: dark, underlined, so it reads as a link without shouting. */
export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={cx('rounded-sm text-surface-bold underline underline-offset-4 hover:text-brand-bold', FOCUS)}>
      {children}
    </a>
  );
}

/**
 * A record reference: TX-ALPHA-SESAME, PMR-2026-0004. Medium weight and dark, so it reads as an
 * identifier, not as prose. No tabular figures: Inter's `tnum` widens the hyphen too, which spread
 * every reference out ("TX - ALPHA - SESAME"). (A monospaced face was tried: it made every
 * reference look like code.)
 */
export function Ref({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('text-label-sm-medium text-surface-bold', className)}>{children}</span>;
}

/** A row that is a link as a whole: hover and focus mark the row, not just its first word. */
function RowLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <a href={href} className={cx('group block transition-colors hover:bg-surface-flat-hover focus-visible:bg-surface-flat-hover', FOCUS, 'focus-visible:ring-inset', className)}>
      {children}
    </a>
  );
}

/** The notice or error an action redirected back with, in this page's words. */
export async function ActionMessages({ searchParams }: { searchParams: SearchParams }) {
  const q = await searchParams;
  const notice = pick(ACTION_NOTICES, one(q.notice));
  const code = one(q.error);
  const error = code ? actionErrorMessage(code) : undefined;
  return (
    <>
      {notice ? <Notice tone="success" title={notice} /> : null}
      {error ? <Notice tone="negative" title={error} /> : null}
    </>
  );
}

/**
 * Tabs that are plain links (?tab=…), so each view has a URL and works without JavaScript. Inside a
 * RecordHeader (`inBand`) they sit on the band's bottom edge, so the current tab's underline meets it.
 */
export function Tabs({ base, current, tabs, inBand = false }: { base: string; current: string; tabs: { value: string; label: string; count?: number }[]; inBand?: boolean }) {
  return (
    <nav aria-label="Sections" className={cx('flex gap-6 overflow-x-auto', inBand ? '-mb-5' : '-mb-px border-b border-surface-subtle')}>
      {tabs.map((t) => {
        const active = t.value === current;
        return (
          <a
            key={t.value}
            href={t.value === tabs[0]!.value ? base : `${base}?tab=${t.value}`}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'flex h-11 shrink-0 items-center gap-1.5 border-b-2 text-label-base-medium',
              FOCUS,
              active ? 'border-brand-bold text-surface-bold' : 'border-transparent text-surface-subtle hover:text-surface-bold',
            )}
          >
            {t.label}
            {t.count ? <span className="rounded-md bg-surface-flat px-1.5 text-label-xs-medium text-surface-subtle tabular-nums shadow-xs">{t.count}</span> : null}
          </a>
        );
      })}
    </nav>
  );
}

// ── status words ─────────────────────────────────────────────────────────────────────────────────

const REPORT: Record<ReportView['status'], [Tone, string]> = {
  draft: ['neutral', 'Draft'],
  submitted: ['warning', 'Awaiting verification'],
  published: ['success', 'Published'],
  superseded: ['neutral', 'Superseded'],
};
export const ReportStatusPill = ({ status }: { status: ReportView['status'] }) => <StatusPill tone={REPORT[status][0]}>{REPORT[status][1]}</StatusPill>;
const ReportStatusText = ({ status }: { status: ReportView['status'] }) => <StatusText tone={REPORT[status][0]}>{REPORT[status][1]}</StatusText>;

const ALERT: Record<AlertView['status'], [Tone, string]> = {
  open: ['negative', 'Open'],
  acknowledged: ['warning', 'Acknowledged'],
  resolved: ['success', 'Resolved'],
};
export const AlertStatusPill = ({ status }: { status: AlertView['status'] }) => <StatusPill tone={ALERT[status][0]}>{ALERT[status][1]}</StatusPill>;

const SEVERITY: Record<AlertView['severity'], Tone> = { high: 'negative', medium: 'warning', low: 'neutral' };
export const Severity = ({ level }: { level: AlertView['severity'] }) => (
  <StatusPill tone={SEVERITY[level]}>{`${level[0]!.toUpperCase()}${level.slice(1)} severity`}</StatusPill>
);

export const TransactionStatus = ({ status }: { status: TransactionSummary['status'] }) =>
  status === 'active' ? <StatusPill tone="success">Active</StatusPill> : <StatusPill tone="neutral">Closed</StatusPill>;

export function ProgressBar({ pct, tone = 'brand', label, thin = false }: { pct: number; tone?: 'brand' | 'negative' | 'success' | 'warning'; label: string; thin?: boolean }) {
  const fill = { negative: 'bg-negative-bold', success: 'bg-success-bold', warning: 'bg-warning-bold', brand: 'bg-brand-bold' }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className={cx('w-full overflow-hidden rounded-full bg-surface-subtle', thin ? 'h-1' : 'h-1.5')}>
      <div className={cx('h-full rounded-full', fill)} style={{ width: `${Math.max(pct > 0 ? 2 : 0, Math.min(100, pct))}%` }} />
    </div>
  );
}

const pctOf = (part: string, whole: string) => (Number(whole) > 0 ? Math.round((Number(part) / Number(whole)) * 100) : 0);

// ── lists ────────────────────────────────────────────────────────────────────────────────────────

/** Transactions as a table on wide screens and as rows on a phone, where columns would squeeze. */
export function TransactionList({ items, show }: { items: TransactionSummary[]; show: 'investor' | 'investee' | 'both' }) {
  if (items.length === 0) return <EmptyState title="No transactions yet" description="A transaction appears here once Prudent records it." />;
  const party = (t: TransactionSummary) => (show === 'investor' ? t.investee.name : show === 'investee' ? t.investor.name : `${t.investor.name} → ${t.investee.name}`);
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
                    <a href={`/transactions/${t.id}`} className={cx('flex flex-col gap-0.5 after:absolute after:inset-0', FOCUS, 'rounded-sm')}>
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
                        {paid}% of <MoneyText amount={t.capitalDeployed} currency={t.currency} size="xs" compact />
                      </span>
                    </span>
                  </Td>
                  <Td className="text-surface-subtle whitespace-nowrap">{formatDate(t.maturityDate)}</Td>
                  <Td>
                    {t.openAlerts > 0 ? (
                      <StatusText tone="negative">{`${t.openAlerts} open alert${t.openAlerts > 1 ? 's' : ''}`}</StatusText>
                    ) : t.status === 'active' ? (
                      <StatusText tone="success">On track</StatusText>
                    ) : (
                      <StatusText tone="neutral">Closed</StatusText>
                    )}
                  </Td>
                  <Td align="right">
                    <MoneyText amount={t.outstandingPrincipal} currency={t.currency} size="sm" className="font-medium" />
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
                <MoneyText amount={t.outstandingPrincipal} currency={t.currency} size="sm" compact className="font-medium" />
              </span>
              <span className="flex items-center justify-between gap-2 text-body-sm-normal text-surface-subtle">
                <span className="truncate">
                  {t.commodity} · {party(t)}
                </span>
                {t.openAlerts > 0 ? <StatusText tone="negative">{`${t.openAlerts} alert${t.openAlerts > 1 ? 's' : ''}`}</StatusText> : null}
              </span>
            </RowLink>
          </li>
        ))}
      </ul>
    </>
  );
}

const REPORT_TILE: Record<ReportView['status'], [Icon, TileTone]> = {
  draft: [IconReports, 'neutral'],
  submitted: [IconReview, 'info'],
  published: [IconPublished, 'brand'],
  superseded: [IconReports, 'neutral'],
};

export function ReportList({ items, empty }: { items: ReportView[]; empty?: string }) {
  if (items.length === 0) return <EmptyState title="No reports" description={empty ?? 'Published monitoring reports appear here.'} />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((r) => {
        const [icon, tone] = REPORT_TILE[r.status];
        return (
          <li key={r.id}>
            <RowLink href={`/reports/${r.id}`} className="flex items-center gap-3.5 px-4 py-3">
              <IconTile icon={icon} tone={r.status === 'published' && r.issuesFound === true ? 'warning' : tone} />
              <span className="grid min-w-0 flex-1 grid-cols-1 gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-baseline gap-2">
                    <Ref>{r.reference}</Ref>
                    {r.revision > 1 ? <span className="text-label-xs-normal text-surface-subtle">rev. {r.revision}</span> : null}
                  </span>
                  <span className="truncate text-body-sm-normal text-surface-subtle">
                    {r.transaction.investee}, {r.transaction.commodity.toLowerCase()} · visited {shortDate(r.visitDate)}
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

const SEVERITY_TILE: Record<AlertView['severity'], TileTone> = { high: 'negative', medium: 'warning', low: 'neutral' };

export function AlertList({ items, linked = true, empty }: { items: AlertView[]; linked?: boolean; empty?: string }) {
  if (items.length === 0) return <EmptyState title="No alerts" description={empty ?? 'Nothing needs attention.'} />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((a) => {
        const resolved = a.status === 'resolved';
        const body = (
          <span className="flex items-center gap-3.5 px-4 py-3">
            <IconTile icon={resolved ? IconCheckCircle : IconWarning} tone={resolved ? 'success' : SEVERITY_TILE[a.severity]} />
            <span className="grid min-w-0 flex-1 grid-cols-1 gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={cx('truncate text-label-base-medium', resolved ? 'text-surface-subtle' : 'text-surface-bold')}>{a.title}</span>
                <span className="truncate text-body-sm-normal text-surface-subtle">
                  <Ref className="text-surface-subtle">{a.transaction.reference}</Ref> · {a.severity} · raised {formatDate(a.raisedOn)}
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

function dueText(m: MilestoneView): string {
  if (m.status === 'achieved') return `Achieved · due ${shortDate(m.dueDate)}`;
  if (m.status === 'overdue') return `${-m.daysToDue} day${m.daysToDue === -1 ? '' : 's'} late`;
  if (m.status === 'upcoming') return m.daysToDue === 0 ? 'Due today' : `Due in ${m.daysToDue} day${m.daysToDue === 1 ? '' : 's'}`;
  return 'Cancelled';
}

const MILESTONE_TONE: Record<MilestoneView['status'], TileTone> = { overdue: 'negative', achieved: 'success', upcoming: 'brand', cancelled: 'neutral' };

export function MilestoneList({ items, showTransaction = true }: { items: MilestoneView[]; showTransaction?: boolean }) {
  if (items.length === 0) return <EmptyState title="No milestones" description="Milestones agreed on a transaction appear here." />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((m) => {
        const tone = MILESTONE_TONE[m.status];
        return (
          <li key={m.id} className="flex items-center gap-3.5 px-4 py-3">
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
                  <span className={cx('text-label-xs-medium', m.status === 'overdue' ? 'text-negative-bold' : m.status === 'achieved' ? 'text-success-bold' : 'text-surface-subtle')}>{dueText(m)}</span>
                  <span className="text-label-xs-medium text-surface-bold tabular-nums">{m.progressPct}%</span>
                </span>
                <ProgressBar
                  pct={m.progressPct}
                  tone={m.status === 'achieved' ? 'success' : m.status === 'overdue' ? 'negative' : 'brand'}
                  label={`${m.title}: ${m.progressPct}%`}
                />
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const PARTY: Record<RecommendationView['responsible'], string> = { investee: 'the investee', prudent: 'Prudent', investor: 'the investor' };
const PRIORITY: Record<RecommendationView['priority'], Tone> = { high: 'negative', medium: 'warning', low: 'neutral' };

const PRIORITY_TILE: Record<RecommendationView['priority'], TileTone> = { high: 'negative', medium: 'warning', low: 'neutral' };

export function RecommendationList({ items, action }: { items: RecommendationView[]; action?: (r: RecommendationView) => ReactNode }) {
  if (items.length === 0) return <EmptyState title="No recommendations" description="What Prudent's monitoring asks for appears here." />;
  return (
    <ul className="flex flex-col divide-y divide-surface-faint">
      {items.map((r) => {
        const done = r.status === 'done';
        return (
          <li key={r.id} className="flex items-start gap-3.5 px-4 py-3">
            <IconTile icon={done ? IconCheckCircle : IconLightbulb} tone={done ? 'success' : PRIORITY_TILE[r.priority]} />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-start justify-between gap-4">
                <span className={cx('text-label-base-medium', done ? 'text-surface-subtle line-through' : 'text-surface-bold')}>{r.title}</span>
                {done ? <StatusText tone="success">Done</StatusText> : <StatusText tone={PRIORITY[r.priority]}>{`${r.priority[0]!.toUpperCase()}${r.priority.slice(1)}`}</StatusText>}
              </span>
              {r.detail && !done ? <span className="text-body-sm-normal text-surface-subtle">{r.detail}</span> : null}
              <span className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-label-xs-normal text-surface-subtle">
                <span>
                  For {PARTY[r.responsible]} · {r.recordedBy}, {shortDate(r.recordedOn)}
                </span>
                {action && !done ? action(r) : null}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** What kind of event an activity line records, read from its wording: it picks the line's icon. */
function activityKind(text: string): [Icon, TileTone] {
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
export function ActivityList({ items, showTransaction = true }: { items: ActivityView[]; showTransaction?: boolean }) {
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
                  {i < d.items.length - 1 ? <span aria-hidden className="absolute top-8 bottom-0.5 left-3.5 w-px bg-surface-subtle" /> : null}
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

/**
 * A figure that is also a way in: what needs attention, how many, and a link to exactly that list.
 * The icon tile's tone says how urgent; the number says how much.
 */
export function AttentionTile({ href, icon, tone, label, value, detail }: { href: string; icon: Icon; tone: TileTone; label: string; value: number; detail?: string }) {
  return (
    <a
      href={href}
      className={cx(
        'group flex items-center gap-4 rounded-2xl border border-surface-faint bg-surface-flat p-4 shadow-xs transition-[border-color,box-shadow] hover:border-surface-subtle hover:shadow-sm',
        FOCUS,
      )}
    >
      <IconTile icon={icon} tone={value === 0 ? 'neutral' : tone} size="lg" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-label-sm-medium text-surface-subtle">{label}</span>
        <span className="flex items-baseline gap-2">
          <span className="text-amount-lg text-surface-bold tabular-nums">{value}</span>
          {detail ? <span className="truncate text-label-xs-normal text-surface-subtle">{detail}</span> : null}
        </span>
      </span>
      <IconArrowRight size={16} className="shrink-0 text-surface-muted transition-transform group-hover:translate-x-0.5 group-hover:text-surface-bold" />
    </a>
  );
}

/**
 * The book at a glance: what is out, how much has come back, and the same split for every
 * transaction, so the one lagging behind shows before a number is read.
 */
export function BookPanel({
  portfolio: p,
  transactions,
  title = 'The book',
  lead = 'Outstanding principal',
  deployed = 'Deployed',
  counterparty = 'investee',
}: {
  portfolio: Portfolio;
  transactions: TransactionSummary[];
  title?: string;
  lead?: string;
  deployed?: string;
  /** Who each row names: the side of the deal the reader is not on. */
  counterparty?: 'investee' | 'investor';
}) {
  const repaid = Number(p.principalRepaid);
  const outstanding = Number(p.outstandingPrincipal);
  const pct = pctOf(p.principalRepaid, p.capitalDeployed);
  return (
    <Card title={title} actions={<a href="/transactions" className={MORE_LINK}>All transactions</a>} padded={false}>
      <div className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div className="flex flex-col gap-1">
            <span className="text-label-sm-medium text-surface-subtle">{lead}</span>
            <MoneyText amount={p.outstandingPrincipal} currency={p.currency} size="xl" compact className="text-surface-bold" />
          </div>
          <dl className="flex gap-8">
            <div className="flex flex-col gap-0.5">
              <dt className="text-label-xs-normal text-surface-subtle">{deployed}</dt>
              <dd className="text-label-lg-semibold text-surface-bold"><MoneyText amount={p.capitalDeployed} currency={p.currency} size="md" compact /></dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-label-xs-normal text-surface-subtle">Repaid</dt>
              <dd className="text-label-lg-semibold text-surface-bold"><MoneyText amount={p.principalRepaid} currency={p.currency} size="md" compact /></dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-label-xs-normal text-surface-subtle">Transactions</dt>
              <dd className="text-label-lg-semibold text-surface-bold tabular-nums">{p.transactionCount}</dd>
            </div>
          </dl>
        </div>
        <Meter
          label="Principal"
          segments={[
            { value: repaid, label: 'Repaid', tone: 'brand', display: `${pct}%` },
            { value: outstanding, label: 'Outstanding', tone: 'track', display: `${100 - pct}%` },
          ]}
        />
      </div>
      <ul className="flex flex-col divide-y divide-surface-faint border-t border-surface-faint">
        {transactions.map((t) => {
          const paid = pctOf(t.principalRepaid, t.capitalDeployed);
          return (
            <li key={t.id}>
              <RowLink href={`/transactions/${t.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_7rem]">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <Ref>{t.reference}</Ref>
                    {t.openAlerts > 0 ? (
                      <span className="flex items-center gap-1 text-label-xs-medium text-negative-bold">
                        <IconWarning size={12} weight="fill" />
                        {t.openAlerts}
                      </span>
                    ) : null}
                  </span>
                  <span className="truncate text-body-sm-normal text-surface-subtle">
                    {t.commodity} · {t[counterparty].name}
                  </span>
                </span>
                <span className="order-last col-span-2 flex items-center gap-3 md:order-none md:col-span-1">
                  <span className="flex-1">
                    <Meter label={`${t.reference} principal`} height="sm" legend={false} segments={[{ value: Number(t.principalRepaid), label: 'Repaid', tone: 'brand' }, { value: Number(t.outstandingPrincipal), label: 'Outstanding', tone: 'track' }]} />
                  </span>
                  <span className="w-9 text-right text-label-xs-medium text-surface-subtle tabular-nums">{paid}%</span>
                </span>
                <span className="text-right">
                  <MoneyText amount={t.outstandingPrincipal} currency={t.currency} size="sm" compact className="font-medium text-surface-bold" />
                </span>
              </RowLink>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const MORE_LINK = 'rounded-sm text-label-sm-medium text-brand-bold underline-offset-4 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-brand';

export function RepaymentTable({ items }: { items: RepaymentView[] }) {
  if (items.length === 0) return <EmptyState title="No repayments yet" />;
  return (
    <Table caption="Repayments">
      <thead>
        <tr>
          <Th>Received</Th>
          <Th>Reference</Th>
          <Th>Recorded by</Th>
          <Th align="right">Amount</Th>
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
                {r.reversedBy ? <StatusText tone="neutral">Reversed</StatusText> : null}
              </span>
            </Td>
            <Td className="text-surface-subtle">{r.recordedBy}</Td>
            <Td align="right">
              <MoneyText amount={r.kind === 'reversal' ? `-${r.amount}` : r.amount} currency="NGN" size="sm" className="font-medium" />
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

// ── one transaction ──────────────────────────────────────────────────────────────────────────────

export function TransactionFacts({ tx }: { tx: TransactionDetail }) {
  return (
    <SummaryList
      columns={3}
      items={[
        { label: 'Investor', value: tx.investor.name },
        { label: 'Investee', value: tx.investee.name },
        { label: 'Agreement', value: <Ref>{tx.agreementReference}</Ref> },
        { label: 'Commodity', value: `${tx.commodity}, ${tx.expectedVolume} t` },
        { label: 'Procurement price', value: <><MoneyText amount={tx.procurementPrice} currency={tx.currency} size="sm" /> / t</> },
        { label: 'Projected sale price', value: <><MoneyText amount={tx.projectedSalePrice} currency={tx.currency} size="sm" /> / t</> },
        { label: 'Capital deployed', value: <MoneyText amount={tx.capitalDeployed} currency={tx.currency} size="sm" /> },
        { label: 'Term', value: `${formatDate(tx.startDate)} – ${formatDate(tx.maturityDate)}` },
        { label: 'Alert when procurement trails by', value: `${tx.shortfallThresholdPct} %` },
      ]}
    />
  );
}

/** What the latest PUBLISHED report verified. Drafts never reach this panel. */
export function VerifiedCard({ tx }: { tx: TransactionDetail }) {
  const v = tx.verified;
  if (!v)
    return (
      <Card title="Verified on site">
        <p className="text-body-sm-normal text-surface-subtle">Nothing yet. Figures appear when Prudent publishes the first monitoring report.</p>
      </Card>
    );
  const over = v.procurementShortfallPct > tx.shortfallThresholdPct;
  const pct = Math.round((v.procuredVolume / tx.expectedVolume) * 100);
  return (
    <Card
      title="Verified on site"
      actions={
        <span className="text-label-xs-normal text-surface-subtle">
          <TextLink href={`/reports/${v.report.id}`}>{v.report.reference}</TextLink>, {shortDate(v.report.publishedOn)}
        </span>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-amount-lg text-surface-bold tabular-nums">
            {v.procuredVolume} t <span className="text-label-base-normal text-surface-subtle">of {tx.expectedVolume} t procured</span>
          </span>
        </div>
        <ProgressBar pct={pct} tone={over ? 'negative' : 'success'} label="Procured against agreed volume" />
        <div className="flex flex-wrap justify-between gap-2 text-body-sm-normal text-surface-subtle">
          <span>{v.stockOnHand} t in store</span>
          <span className={over ? 'text-negative-bold' : undefined}>
            {v.procurementShortfallPct === 0 ? 'On volume' : `${v.procurementShortfallPct} % behind`}
            {over ? `, past the ${tx.shortfallThresholdPct} % threshold` : ''}
          </span>
        </div>
      </div>
    </Card>
  );
}

export function MarketCard({ market }: { market: MarketView | undefined }) {
  if (!market)
    return (
      <Card title="Market value">
        <p className="text-body-sm-normal text-surface-subtle">No price series for this commodity.</p>
      </Card>
    );
  const thin = market.coverPct < 100;
  return (
    <Card
      title="Market value"
      actions={
        market.freshness === 'current' ? (
          <StatusText tone="success">{market.period}</StatusText>
        ) : (
          <StatusText tone="warning">{`Stale · ${market.period}`}</StatusText>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <span className="text-amount-lg text-surface-bold tabular-nums">
          {market.coverPct} % <span className="text-label-base-normal text-surface-subtle">cover of what is outstanding</span>
        </span>
        <ProgressBar pct={Math.min(100, market.coverPct)} tone={thin ? 'warning' : 'success'} label="Stock value against outstanding principal" />
        <div className="flex flex-wrap justify-between gap-2 text-body-sm-normal text-surface-subtle">
          <span>
            Stock worth <MoneyText amount={market.stockValue} currency={market.currency} size="sm" compact /> at{' '}
            <MoneyText amount={market.pricePerTonne} currency={market.currency} size="sm" compact /> / t
          </span>
          <a href={market.sourceUrl} className="underline underline-offset-4 hover:text-surface-bold" rel="noreferrer noopener" target="_blank">
            {market.source}
          </a>
        </div>
      </div>
    </Card>
  );
}

/** A report's own page body: the facts, what was found, and the evidence. */
export function ReportBody({ report }: { report: ReportView }) {
  return (
    <>
      <Card title="Findings">
        <div className="flex flex-col gap-5">
          <p className="max-w-prose text-body-base-normal text-surface-bold">{report.summary}</p>
          <SummaryList
            columns={3}
            items={[
              { label: 'Procured to date', value: `${report.procuredVolume} t` },
              { label: 'Stock on hand', value: `${report.stockOnHand} t` },
              { label: 'Period', value: `${shortDate(report.period.from)} – ${formatDate(report.period.to)}` },
            ]}
          />
        </div>
      </Card>
      <Card title="Evidence" padded={false} actions={<span className="text-label-xs-normal text-surface-subtle">{report.evidence.length} file{report.evidence.length === 1 ? '' : 's'}</span>}>
        {report.evidence.length === 0 ? (
          <EmptyState title="No evidence attached" />
        ) : (
          <ul className="flex flex-col divide-y divide-surface-faint">
            {report.evidence.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-4 px-5 py-3">
                <span className="flex min-w-0 items-center gap-3">
                  <span aria-hidden className="flex h-9 w-8 shrink-0 items-center justify-center rounded border border-surface-subtle text-[0.625rem] font-semibold text-surface-subtle">
                    {e.type.split('/')[1]?.toUpperCase().slice(0, 4)}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-label-base-medium text-surface-bold">{e.name}</span>
                    <span className="text-label-xs-normal text-surface-subtle">
                      {(e.sizeBytes / 1_048_576).toFixed(1)} MB · {e.addedBy}, {shortDate(e.addedOn)}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 text-label-sm-medium text-surface-subtle" title="Sample data: no file is stored">
                  Download
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** Who did what to a report, in order. Prudent sees the whole trail; others see who published it. */
export function ReviewTrail({ report, full }: { report: ReportView; full: boolean }) {
  const steps: { label: string; who?: string | null; on?: string | null; done: boolean }[] = full
    ? [
        { label: 'Drafted', who: report.author, on: report.visitDate, done: true },
        { label: 'Submitted for verification', on: report.submittedOn, done: Boolean(report.submittedOn) },
        { label: 'Published', who: report.publishedBy, on: report.publishedOn, done: Boolean(report.publishedOn) },
      ]
    : [{ label: 'Verified and published', who: report.publishedBy, on: report.publishedOn, done: true }];
  return (
    <ol className="flex flex-col gap-3">
      {steps.map((s) => (
        <li key={s.label} className="flex gap-3">
          <span aria-hidden className={cx('mt-1.5 size-2 shrink-0 rounded-full', s.done ? 'bg-brand-bold' : 'border border-surface-muted')} />
          <span className="flex flex-col">
            <span className={cx('text-label-sm-medium', s.done ? 'text-surface-bold' : 'text-surface-subtle')}>{s.label}</span>
            {s.done ? (
              <span className="text-label-xs-normal text-surface-subtle">
                {[s.who, s.on ? formatDate(s.on) : null].filter(Boolean).join(', ')}
              </span>
            ) : null}
          </span>
        </li>
      ))}
      {full && report.contributors.length > 0 ? (
        <li className="border-t border-surface-faint pt-3 text-label-xs-normal text-surface-subtle">Worked on by {report.contributors.map((c) => c.name).join(', ')}</li>
      ) : null}
      {!full ? <li className="text-label-xs-normal text-surface-subtle">A published report never changes. A correction is issued as a new revision.</li> : null}
    </ol>
  );
}
