import type { MilestoneKind, MilestoneStatus } from '@ark-prudent/contracts';

/** What the verified record says, for one transaction. Drafts never reach here (A3). */
export type VerifiedFacts = {
  /** The current verified report (latest period), if any has a verified volume. */
  report: {
    id: string;
    reference: string;
    revision: number;
    volume: string;
    periodEnd: string;
    publishedAt: string;
  } | null;
  /** The repayment ledger, oldest first. */
  repayments: { id: string; amount: bigint; receivedOn: string }[];
};

export type MilestoneFacts = {
  kind: MilestoneKind;
  status: 'open' | 'achieved' | 'cancelled';
  dueDate: string;
  targetVolume: string | null;
  targetAmount: bigint | null;
  /** For an achieved activity: the report it cites. */
  confirmedBy: {
    id: string;
    reference: string;
    revision: number;
    periodEnd: string;
    publishedAt: string;
  } | null;
};

export type ReportBasis = {
  kind: 'report';
  report: { id: string; reference: string; revision: number };
  periodEnd: string;
  publishedAt: string;
};
export type Basis = ReportBasis | { kind: 'repayment'; repaymentId: string; receivedOn: string };

export type Progress = {
  status: MilestoneStatus;
  daysToDue: number;
  actual: string | null;
  progressBps: number | null;
  achievedOn: string | null;
  late: boolean | null;
  basis: Basis | null;
};

/**
 * A milestone's progress against the verified record, as of `today` (UTC, YYYY-MM-DD).
 *
 * - Procurement: met when the CURRENT verified volume reaches the target, the same figure the
 *   transaction's verified metrics show (ADR-027), so an amendment that lowers it un-meets it.
 * - Repayment: met on the date the cumulative principal repaid first reaches the target.
 * - Activity: met when Prudent confirmed it from a published report; the report's period end is
 *   when the record shows it happened.
 * - Not met: overdue after the due date, upcoming until then. Cancelled is final.
 */
export function milestoneProgress(m: MilestoneFacts, facts: VerifiedFacts, today: string): Progress {
  const daysToDue = daysBetween(today, m.dueDate);
  const unmet = (actual: string | null, progressBps: number | null, basis: Basis | null): Progress => ({
    status: m.status === 'cancelled' ? 'cancelled' : today > m.dueDate ? 'overdue' : 'upcoming',
    daysToDue,
    actual,
    progressBps,
    achievedOn: null,
    late: null,
    basis,
  });
  const met = (
    actual: string | null,
    progressBps: number | null,
    achievedOn: string,
    basis: Basis,
  ): Progress => ({
    status: m.status === 'cancelled' ? 'cancelled' : 'achieved',
    daysToDue,
    actual,
    progressBps,
    achievedOn,
    late: achievedOn > m.dueDate,
    basis,
  });

  if (m.kind === 'procurement') {
    const target = thousandths(m.targetVolume!);
    const r = facts.report;
    if (!r) return unmet(null, 0, null);
    const basis: ReportBasis = {
      kind: 'report',
      report: { id: r.id, reference: r.reference, revision: r.revision },
      periodEnd: r.periodEnd,
      publishedAt: r.publishedAt,
    };
    const actual = thousandths(r.volume);
    const bps = ratioBps(actual, target);
    return actual >= target ? met(r.volume, bps, r.periodEnd, basis) : unmet(r.volume, bps, basis);
  }

  if (m.kind === 'repayment') {
    const target = m.targetAmount!;
    let repaid = 0n;
    for (const p of facts.repayments) {
      repaid += p.amount;
      if (repaid >= target) {
        const total = facts.repayments.reduce((s, x) => s + x.amount, 0n);
        return met(total.toString(), ratioBps(total, target), p.receivedOn, {
          kind: 'repayment',
          repaymentId: p.id,
          receivedOn: p.receivedOn,
        });
      }
    }
    return unmet(repaid.toString(), ratioBps(repaid, target), null);
  }

  const c = m.confirmedBy;
  if (m.status === 'achieved' && c)
    return met(null, null, c.periodEnd, {
      kind: 'report',
      report: { id: c.id, reference: c.reference, revision: c.revision },
      periodEnd: c.periodEnd,
      publishedAt: c.publishedAt,
    });
  return unmet(null, null, null);
}

/** A decimal with up to 3 places as an integer count of thousandths: exact, unlike a float. */
function thousandths(v: string): bigint {
  const [whole, fraction = ''] = v.split('.');
  return BigInt(whole!) * 1000n + BigInt((fraction + '000').slice(0, 3));
}

/** actual / target in basis points, rounded down and capped at 100%. */
function ratioBps(actual: bigint, target: bigint): number {
  const bps = (actual * 10_000n) / target;
  return Number(bps > 10_000n ? 10_000n : bps);
}

/** Whole calendar days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
