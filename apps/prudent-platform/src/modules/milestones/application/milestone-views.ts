import type { Milestone as MilestoneView, MilestoneKind, MilestoneStatus } from '@ark-prudent/contracts';
import type { Tx } from '@ark-prudent/database';
import { ApiException } from '../../../infrastructure/api-exception';
import type { Member } from '../../organizations/domain/membership';
import { milestoneProgress } from '../domain/model';
import {
  type MilestoneRow,
  readMilestones,
  readVerifiedFacts,
} from '../infrastructure/persistence/milestone-read';

export const milestoneNotFound = () => new ApiException('not_found', { message: 'Milestone not found.' });

/**
 * Milestones the member can see, each with its progress against the verified record as of
 * `today`. The status is computed, so the filter on it is applied after the computation.
 */
export async function milestoneViews(
  tx: Tx,
  member: Member,
  filter: { id?: string; transactionId?: string; kind?: MilestoneKind; status?: MilestoneStatus },
  today: string,
): Promise<MilestoneView[]> {
  const rows = await readMilestones(tx, member, filter);
  const facts = await readVerifiedFacts(tx, [...new Set(rows.map((r) => r.transactionId))]);
  const views = rows.map((r) => toView(r, facts.get(r.transactionId)!, today));
  return filter.status ? views.filter((v) => v.status === filter.status) : views;
}

/**
 * Refuses to CANCEL a milestone its verified data meets as of now, so a target the investee met is
 * never turned into "cancelled". A procurement or repayment milestone is never STORED as achieved
 * (ADR-030 §2), so the aggregate's own check sees it open; this reads the computed status after the
 * row lock. It is not "final": the current verified report can change and un-meet it, and the
 * milestone can still be REVISED with a reason (a mistyped target corrected, a due date moved so a
 * term amendment can pass, ADR-031), each revision audited with its old and new values.
 */
export async function requireNotMetToCancel(
  tx: Tx,
  member: Member,
  id: string,
  today: string,
): Promise<void> {
  const view = await milestoneView(tx, member, id, today);
  // A confirmed activity is STORED achieved and final: the aggregate refuses it milestone_not_open.
  if (view.kind !== 'activity' && view.status === 'achieved')
    throw new ApiException('milestone_met', { meta: { status: 'achieved' } });
}

export async function milestoneView(
  tx: Tx,
  member: Member,
  id: string,
  today: string,
): Promise<MilestoneView> {
  const [view] = await milestoneViews(tx, member, { id }, today);
  if (!view) throw milestoneNotFound();
  return view;
}

function toView(
  r: MilestoneRow,
  facts: Parameters<typeof milestoneProgress>[1],
  today: string,
): MilestoneView {
  const confirmed =
    r.status === 'achieved' && r.confirmedReportId
      ? {
          id: r.confirmedReportId,
          reference: r.confirmedReportReference!,
          revision: r.confirmedReportRevision!,
          periodEnd: r.confirmedReportPeriodEnd!,
          publishedAt: r.confirmedReportPublishedAt!.toISOString(),
        }
      : null;
  const p = milestoneProgress(
    {
      kind: r.kind,
      status: r.status,
      dueDate: r.dueDate,
      targetVolume: r.targetVolume,
      targetAmount: r.targetAmount === null ? null : BigInt(r.targetAmount),
      confirmedBy: confirmed,
    },
    facts,
    today,
  );
  return {
    id: r.id,
    transaction: { id: r.transactionId, reference: r.transactionReference },
    kind: r.kind,
    title: r.title,
    description: r.description,
    dueDate: r.dueDate,
    target: {
      volume: r.targetVolume,
      unit: r.targetVolume === null ? null : r.unit,
      amount: r.targetAmount,
      currency: r.targetAmount === null ? null : r.currency,
    },
    status: p.status,
    daysToDue: p.daysToDue,
    progress: {
      actual: p.actual,
      progressBps: p.progressBps,
      achievedOn: p.achievedOn,
      late: p.late,
      basis: p.basis,
    },
    confirmed:
      confirmed && r.confirmedById && r.achievedAt
        ? {
            by: { id: r.confirmedById, name: r.confirmedByName! },
            at: r.achievedAt.toISOString(),
            report: { id: confirmed.id, reference: confirmed.reference, revision: confirmed.revision },
            note: r.achievementNote,
          }
        : null,
    cancelled:
      r.status === 'cancelled' && r.cancelledById && r.cancelledAt
        ? {
            by: { id: r.cancelledById, name: r.cancelledByName! },
            at: r.cancelledAt.toISOString(),
            reason: r.cancelReason!,
          }
        : null,
    createdBy: { id: r.createdById, name: r.createdByName },
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
