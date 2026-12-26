import 'server-only';
import type { ErrorCode } from '@ark-prudent/contracts';
import { can, workedOn } from '../../auth/permissions.js';
import {
  needsAttention,
  type ActionResult,
  type AlertStatus,
  type Kobo,
  type MilestoneView,
  type PortalData,
  type ReportStatus,
  type ReportView,
  type TransactionDetail,
  type TransactionSummary,
  type Viewer,
} from '../types.js';
import type { Milestone, Report, Store, Tx } from './model.js';
import { add, days, naira, sub } from './model.js';
import { DEMO_TODAY } from '../../lib/today.js';
import { save, store, withBookLock } from './store.js';

export function repaid(s: Store, txId: string): Kobo {
  return s.repayments
    .filter((r) => r.txId === txId)
    .reduce((sum, r) => (r.kind === 'repayment' ? add(sum, r.amount) : sub(sum, r.amount)), '0');
}

/**
 * The transaction's latest published report. Published the same day, the one published LATER wins:
 * every report published in the sample book is dated DEMO_TODAY, so a date alone ties, and reports
 * are kept in the order they were created, which is the order they can be published in.
 */
export function currentPublished(s: Store, txId: string): Report | undefined {
  let latest: Report | undefined;
  for (const r of s.reports)
    if (
      r.txId === txId &&
      r.status === 'published' &&
      (latest === undefined || (r.publishedOn ?? '') >= (latest.publishedOn ?? ''))
    )
      latest = r;
  return latest;
}

export function txRef(s: Store, txId: string) {
  const t = s.txs.find((x) => x.id === txId)!;
  return {
    id: t.id,
    reference: t.reference,
    commodity: t.commodity,
    investee: s.orgs.find((o) => o.id === t.investeeId)!.name,
  };
}

export function summary(s: Store, t: Tx): TransactionSummary {
  const paid = repaid(s, t.id);
  const org = (id: string) => ({ id, name: s.orgs.find((o) => o.id === id)!.name });
  return {
    id: t.id,
    reference: t.reference,
    commodity: t.commodity,
    investee: org(t.investeeId),
    investor: org(t.investorId),
    currency: 'NGN',
    capitalDeployed: t.capital,
    principalRepaid: paid,
    outstandingPrincipal: sub(t.capital, paid),
    startDate: t.start,
    maturityDate: t.maturity,
    status: t.closed ? 'closed' : 'active',
    // Needing attention: open or acknowledged. Cleared ones are back within threshold.
    openAlerts: s.alerts.filter((a) => a.txId === t.id && needsAttention(a)).length,
  };
}

export function shortfallPct(t: Tx, procured: number): number {
  return Math.max(0, Math.round(((t.expectedVolume - procured) / t.expectedVolume) * 1000) / 10);
}

export function milestoneView(s: Store, m: Milestone): MilestoneView {
  const t = s.txs.find((x) => x.id === m.txId)!;
  let progress: number;
  let progressLabel: string;
  let targetLabel: string;
  if (m.kind === 'procurement') {
    progress = currentPublished(s, t.id)?.verifiedVolume ?? 0;
    progressLabel = `${progress} t verified`;
    targetLabel = `${m.target} t`;
  } else if (m.kind === 'repayment') {
    progress = Number(BigInt(repaid(s, t.id)) / 100n);
    progressLabel = `₦${progress.toLocaleString('en-NG')} repaid`;
    targetLabel = `₦${m.target.toLocaleString('en-NG')}`;
  } else {
    progress = m.confirmed ? 1 : 0;
    progressLabel = m.confirmed
      ? `Confirmed by Prudent on ${m.confirmed}`
      : 'Awaiting Prudent’s confirmation';
    targetLabel = 'Confirmed by Prudent';
  }
  const achieved = progress >= m.target;
  const daysToDue = days(DEMO_TODAY, m.dueDate);
  return {
    id: m.id,
    transaction: { id: t.id, reference: t.reference },
    kind: m.kind,
    title: m.title,
    dueDate: m.dueDate,
    target: targetLabel,
    progress: progressLabel,
    progressPct: Math.min(100, Math.round((progress / m.target) * 100)),
    status: achieved ? 'achieved' : daysToDue < 0 ? 'overdue' : 'upcoming',
    daysToDue,
  };
}

// ── access ───────────────────────────────────────────────────────────────────────────────────────

export const isPrudent = (v: Viewer) => v.type === 'prudent';

export const canSee = (s: Store, v: Viewer, txId: string) => {
  if (isPrudent(v)) return true;
  const t = s.txs.find((x) => x.id === txId);
  return !!t && (t.investorId === v.organizationId || t.investeeId === v.organizationId);
};

/** Investors and investees see published and superseded reports only (ADR-026). */
export const reportVisible = (v: Viewer, r: Report) =>
  isPrudent(v) || r.status === 'published' || r.status === 'superseded';

export function refuse(error: ErrorCode): ActionResult {
  return { ok: false, error };
}

/** `internal`: Prudent's own working steps (drafts, submissions, returns), never shown to the parties. */
export function log(s: Store, v: Viewer, text: string, txId: string | null, internal = false) {
  s.activity.push({
    id: `a${++s.seq}`,
    on: DEMO_TODAY,
    actor: v.name,
    text,
    txId,
    transaction: null,
    internal,
  });
}

/** Publishing re-evaluates the shortfall rule in the same step, as the API does (ADR-027). */
export function evaluateShortfall(s: Store, report: Report) {
  const t = s.txs.find((x) => x.id === report.txId)!;
  if (report.verifiedVolume === null) return; // a visit that measured nothing says nothing about it
  const pct = shortfallPct(t, report.verifiedVolume);
  const open = s.alerts.find(
    (a) => a.txId === t.id && a.rule === 'procurement_shortfall' && a.status !== 'resolved',
  );
  const detail = `${report.verifiedVolume} t procured of ${t.expectedVolume} t agreed — ${pct} % short against a ${t.thresholdPct} % threshold.`;
  // As the API's RiskAlert.observe: a breach reopens a cleared alert; back within the threshold
  // clears it (it may still be resolved); acknowledgement is only ever from `open`.
  if (pct > t.thresholdPct) {
    if (open) {
      open.observations.push({ on: DEMO_TODAY, detail, report: report.reference });
      if (open.status === 'cleared') open.status = 'open';
    } else {
      s.alerts.push({
        id: `al-${++s.seq}`,
        txId: t.id,
        rule: 'procurement_shortfall',
        title: `Procurement ${pct} % below the agreed volume`,
        severity: 'high',
        status: 'open',
        raisedOn: DEMO_TODAY,
        observations: [{ on: DEMO_TODAY, detail, report: report.reference }],
        acknowledged: null,
        resolved: null,
      });
      s.activity.push({
        id: `a${++s.seq}`,
        on: DEMO_TODAY,
        actor: 'System',
        text: `Raised alert: procurement ${pct} % below the agreed volume`,
        txId: t.id,
        transaction: null,
      });
    }
  } else if (open) {
    open.observations.push({
      on: DEMO_TODAY,
      detail: `${detail} Now within the threshold.`,
      report: report.reference,
    });
    open.status = 'cleared';
  }
}

export const ACTIONS = [
  'submitReport',
  'returnReport',
  'publishReport',
  'createReport',
  'acknowledgeAlert',
  'resolveAlert',
  'recordRepayment',
  'addRecommendation',
  'completeRecommendation',
  'updateContact',
] as const satisfies readonly (keyof PortalData)[];

/** The book as one person sees it. Every action that succeeds is written back to the shared file. */
export function demoData(v: Viewer): PortalData {
  const data = book(store(), v);
  for (const name of ACTIONS) {
    // Each action works on the book as it is NOW, not as it was when the page began: another
    // portal may have written since, and acting on the older copy would overwrite that change.
    // The three portals are separate processes writing one file, so read, change and save happen
    // under a lock: without it two portals acting at once both read the same book and the second
    // save silently drops the first portal's change.
    (data as unknown as Record<string, unknown>)[name] = (...args: unknown[]) =>
      withBookLock(async () => {
        const fresh = store({ reread: true });
        const result = await (book(fresh, v)[name] as (...a: unknown[]) => Promise<ActionResult>)(...args);
        if (result.ok) save(fresh);
        return result;
      });
  }
  return data;
}

// The sample book implements the same async PortalData interface the API-backed source will, so
// its methods are async with nothing to await.
/* eslint-disable @typescript-eslint/require-await */
export function book(s: Store, v: Viewer): PortalData {
  const visibleTxs = () => s.txs.filter((t) => canSee(s, v, t.id));
  const reportView = (r: Report): ReportView => ({ ...r, transaction: txRef(s, r.txId) });

  return {
    async portfolio() {
      const list = visibleTxs()
        .filter((t) => !t.closed)
        .map((t) => summary(s, t));
      return {
        transactionCount: list.length,
        capitalDeployed: add(...list.map((t) => t.capitalDeployed)),
        principalRepaid: add(...list.map((t) => t.principalRepaid)),
        outstandingPrincipal: add(...list.map((t) => t.outstandingPrincipal)),
        currency: 'NGN',
      };
    },
    async transactions() {
      return visibleTxs().map((t) => summary(s, t));
    },
    async transaction(id) {
      const t = s.txs.find((x) => x.id === id);
      if (!t || !canSee(s, v, id)) return undefined;
      const pub = currentPublished(s, id);
      return {
        ...summary(s, t),
        expectedVolume: t.expectedVolume,
        unit: 'tonne',
        procurementPrice: t.procurementPrice,
        projectedSalePrice: t.projectedSalePrice,
        shortfallThresholdPct: t.thresholdPct,
        verified:
          pub && pub.verifiedVolume !== null
            ? {
                report: { id: pub.id, reference: pub.reference, publishedOn: pub.publishedOn! },
                verifiedVolume: pub.verifiedVolume,
                procurementShortfallPct: shortfallPct(t, pub.verifiedVolume),
              }
            : null,
        repayments: s.repayments
          .filter((r) => r.txId === id)
          .sort((a, b) => b.receivedOn.localeCompare(a.receivedOn)),
        closed: t.closed,
      } satisfies TransactionDetail;
    },
    async reports(filter = {}) {
      return s.reports
        .filter((r) => canSee(s, v, r.txId) && reportVisible(v, r))
        .filter((r) => !filter.status || r.status === filter.status)
        .filter((r) => !filter.transactionId || r.txId === filter.transactionId)
        .sort((a, b) => b.reference.localeCompare(a.reference))
        .map(reportView);
    },
    async report(id) {
      const r = s.reports.find((x) => x.id === id);
      return r && canSee(s, v, r.txId) && reportVisible(v, r) ? reportView(r) : undefined;
    },
    async alerts(filter = {}) {
      return s.alerts
        .filter((a) => canSee(s, v, a.txId))
        .filter((a) => !filter.status || a.status === filter.status)
        .filter((a) => !filter.transactionId || a.txId === filter.transactionId)
        .sort((a, b) => b.raisedOn.localeCompare(a.raisedOn))
        .map((a) => ({ ...a, transaction: txRef(s, a.txId) }));
    },
    async alert(id) {
      const a = s.alerts.find((x) => x.id === id);
      return a && canSee(s, v, a.txId) ? { ...a, transaction: txRef(s, a.txId) } : undefined;
    },
    async recommendations(filter = {}) {
      return s.recommendations
        .filter((r) => canSee(s, v, r.txId))
        .filter((r) => !filter.transactionId || r.txId === filter.transactionId)
        .sort((a, b) =>
          a.status === b.status ? b.recordedOn.localeCompare(a.recordedOn) : a.status === 'open' ? -1 : 1,
        )
        .map((r) => ({ ...r, transaction: { id: r.txId, reference: txRef(s, r.txId).reference } }));
    },
    async milestones(filter = {}) {
      return s.milestones
        .filter((m) => canSee(s, v, m.txId))
        .filter((m) => !filter.transactionId || m.txId === filter.transactionId)
        .map((m) => milestoneView(s, m))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    },
    async market(transactionId) {
      const m = s.market.find((x) => x.txId === transactionId);
      if (!m || !canSee(s, v, transactionId)) return undefined;
      const t = s.txs.find((x) => x.id === transactionId)!;
      // As the API (TransactionMarket): the VERIFIED volume at today's price, against what is owed.
      const volume = currentPublished(s, t.id)?.verifiedVolume ?? null;
      if (volume === null) return { ...m, verifiedValue: null, coverPct: null };
      const verifiedValue = naira((Number(m.pricePerTonne) / 100) * volume);
      const outstanding = sub(t.capital, repaid(s, t.id));
      const coverPct =
        BigInt(outstanding) > 0n ? Math.round((Number(verifiedValue) / Number(outstanding)) * 100) : null;
      return { ...m, verifiedValue, coverPct };
    },
    async activity(filter = {}) {
      return s.activity
        .filter((a) => (a.txId ? canSee(s, v, a.txId) : isPrudent(v)) && (isPrudent(v) || !a.internal))
        .filter((a) => !filter.transactionId || a.txId === filter.transactionId)
        .slice()
        .reverse()
        .slice(0, filter.limit ?? 50)
        .map(({ internal: _internal, txId: _txId, ...a }) => ({
          ...a,
          transaction: _txId ? txRef(s, _txId).reference : null,
        }));
    },
    async organizations(filter = {}) {
      const all = isPrudent(v) ? s.orgs : s.orgs.filter((o) => o.id === v.organizationId);
      return all.filter((o) => !filter.type || o.type === filter.type);
    },
    async organization(id) {
      return isPrudent(v) || id === v.organizationId ? s.orgs.find((o) => o.id === id) : undefined;
    },
    async people(organizationId) {
      if (!isPrudent(v) && organizationId !== v.organizationId) return [];
      return s.people.filter((p) => p.organizationId === organizationId);
    },

    // ── actions: the same refusals, with the same codes, as the API ──────────────────────────────
    async submitReport(id) {
      const r = s.reports.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'submitReport')) return refuse('forbidden');
      if (r.status !== 'draft') return refuse('report_not_editable');
      r.status = 'submitted';
      r.submittedOn = DEMO_TODAY;
      r.returnRemarks = null;
      if (!workedOn(r, v)) r.contributors.push({ id: v.userId, name: v.name });
      log(s, v, `Submitted ${r.reference} for verification`, r.txId, true);
      return { ok: true, notice: 'report_submitted' };
    },
    async returnReport(id, remarks) {
      const r = s.reports.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'returnReport')) return refuse('forbidden');
      if (r.status !== 'submitted') return refuse('report_not_submitted');
      if (workedOn(r, v)) return refuse('maker_checker_required');
      r.status = 'draft';
      r.returnRemarks = remarks.trim();
      log(s, v, `Returned ${r.reference} to draft: ${remarks.trim()}`, r.txId, true);
      return { ok: true, notice: 'report_returned' };
    },
    async publishReport(id, issuesFound) {
      const r = s.reports.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'publishReport')) return refuse('forbidden');
      if (r.status !== 'submitted') return refuse('report_not_submitted');
      if (workedOn(r, v)) return refuse('maker_checker_required');
      r.status = 'published';
      r.issuesFound = issuesFound;
      r.publishedOn = DEMO_TODAY;
      r.publishedBy = v.name;
      log(s, v, `Published ${r.reference}${issuesFound ? ' — issues found' : ''}`, r.txId);
      evaluateShortfall(s, r);
      return { ok: true, notice: 'report_published' };
    },
    async createReport(input) {
      const t = s.txs.find((x) => x.id === input.transactionId);
      if (!t || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'draftReport')) return refuse('forbidden');
      if (t.closed) return refuse('transaction_closed');
      const n = s.reports.length + 1;
      const report: Report = {
        id: `rep-${String(++s.seq).padStart(4, '0')}`,
        reference: `PMR-2026-${String(n).padStart(4, '0')}`,
        revision: 1,
        txId: t.id,
        status: 'draft',
        period: { from: currentPublished(s, t.id)?.period.to ?? t.start, to: input.visitDate },
        visitDates: [input.visitDate],
        draftedOn: DEMO_TODAY,
        siteLocation: input.siteLocation.trim(),
        verifiedVolume: input.verifiedVolume,
        summary: input.summary.trim(),
        issuesFound: null,
        author: v.name,
        contributors: [{ id: v.userId, name: v.name }],
        submittedOn: null,
        publishedOn: null,
        publishedBy: null,
        returnRemarks: null,
        supersedes: null,
        amendmentReason: null,
        evidence: [],
      };
      s.reports.push(report);
      log(s, v, `Drafted ${report.reference}`, t.id, true);
      return { ok: true, notice: 'report_created', id: report.id };
    },
    async acknowledgeAlert(id, note) {
      const a = s.alerts.find((x) => x.id === id);
      if (!a || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'acknowledgeAlert')) return refuse('forbidden');
      if (a.status !== 'open') return refuse('alert_not_open');
      a.status = 'acknowledged';
      a.acknowledged = { by: v.name, on: DEMO_TODAY, note: note.trim() };
      log(s, v, `Acknowledged alert: ${a.title.toLowerCase()}`, a.txId);
      return { ok: true, notice: 'alert_acknowledged' };
    },
    async resolveAlert(id, note) {
      const a = s.alerts.find((x) => x.id === id);
      if (!a || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'resolveAlert')) return refuse('forbidden');
      if (a.status === 'resolved') return refuse('alert_already_resolved');
      a.status = 'resolved';
      a.resolved = { by: v.name, on: DEMO_TODAY, note: note.trim() };
      log(s, v, `Resolved alert: ${a.title.toLowerCase()}`, a.txId);
      return { ok: true, notice: 'alert_resolved' };
    },
    async recordRepayment(transactionId, input) {
      const t = s.txs.find((x) => x.id === transactionId);
      if (!t || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'recordRepayment')) return refuse('forbidden');
      if (t.closed) return refuse('transaction_closed');
      const amount = input.amount;
      // As the API (Transaction.recordRepayment): the same reference with the same amount and date is
      // a replay of one already recorded (a double click, a retried request), answered as success
      // without a second row; only a DIFFERENT amount or date under that reference is refused.
      const existing = s.repayments.find((r) => r.txId === t.id && r.reference === input.reference.trim());
      if (existing)
        return existing.amount === amount && existing.receivedOn === input.receivedOn
          ? { ok: true, notice: 'repayment_recorded' }
          : refuse('reference_taken');
      if (BigInt(amount) > BigInt(sub(t.capital, repaid(s, t.id))))
        return refuse('repayment_exceeds_outstanding');
      s.repayments.push({
        id: `rp-${++s.seq}`,
        txId: t.id,
        reference: input.reference.trim(),
        amount,
        receivedOn: input.receivedOn,
        kind: 'repayment',
        reverses: null,
        reversedBy: null,
      });
      log(
        s,
        v,
        `Recorded repayment ${input.reference.trim()}: ₦${(Number(amount) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`,
        t.id,
      );
      return { ok: true, notice: 'repayment_recorded' };
    },
    async addRecommendation(transactionId, input) {
      const t = s.txs.find((x) => x.id === transactionId);
      if (!t || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'addRecommendation')) return refuse('forbidden');
      if (t.closed) return refuse('transaction_closed');
      s.recommendations.push({
        id: `rec-${++s.seq}`,
        txId: t.id,
        title: input.title.trim(),
        detail: input.detail.trim(),
        priority: input.priority,
        responsible: input.responsible,
        dueDate: input.dueDate ?? null,
        status: 'open',
        recordedBy: v.name,
        recordedOn: DEMO_TODAY,
        closureNote: null,
      });
      log(s, v, `Recorded recommendation: ${input.title.trim()}`, t.id);
      return { ok: true, notice: 'recommendation_added' };
    },
    async completeRecommendation(id, note) {
      const r = s.recommendations.find((x) => x.id === id);
      if (!r || !isPrudent(v)) return refuse('not_found');
      if (!can(v, 'completeRecommendation')) return refuse('forbidden');
      if (r.status !== 'open') return refuse('recommendation_not_open');
      r.status = 'done';
      r.closureNote = note.trim();
      log(s, v, `Marked done: ${r.title}`, r.txId);
      return { ok: true, notice: 'recommendation_done' };
    },
    async updateContact(input) {
      const org = s.orgs.find((o) => o.id === v.organizationId)!;
      // The address is not the organisation's to change here: in the API it is a Prudent edit, with a reason.
      org.contact = { ...org.contact, email: input.email.trim(), phone: input.phone.trim() };
      log(s, v, `${org.name} updated its contact details`, null);
      return { ok: true, notice: 'contact_saved' };
    },
  };
}

export type { AlertStatus, ReportStatus };
/* eslint-enable @typescript-eslint/require-await */
