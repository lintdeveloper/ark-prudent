import type { MilestoneKind } from '@ark-prudent/contracts';
import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { ApiException } from '../../../../infrastructure/api-exception';
import { MilestoneAchieved, MilestoneCancelled, MilestoneRevised, MilestoneSet } from '../events';
import { MilestoneId } from '../value-objects';

export type MilestoneState = 'open' | 'achieved' | 'cancelled';

/** The transaction's terms a milestone must fit inside. */
export type TransactionTerms = { startDate: string; maturityDate: string; capitalDeployed: bigint };

export interface MilestoneSnapshot {
  id: string;
  tenantId: string;
  transactionId: string;
  kind: MilestoneKind;
  title: string;
  description: string | null;
  dueDate: string;
  /** A decimal with up to 3 places, in the transaction's unit. */
  targetVolume: string | null;
  targetAmount: bigint | null;
  status: MilestoneState;
  achievedByReportId: string | null;
  achievedByUserId: string | null;
  achievedAt: Date | null;
  achievementNote: string | null;
  cancelledByUserId: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

type State = Omit<MilestoneSnapshot, 'id' | 'createdAt' | 'updatedAt'>;
type Target = { targetVolume?: string; targetAmount?: string };

/**
 * A milestone agreed on a transaction (ADR-030).
 *
 * - Procurement and repayment milestones carry a target and are met by verified figures (the
 *   current published report, the repayment ledger), computed when read; nobody marks them.
 * - An activity has no figure. Prudent confirms it by citing a published report on the same
 *   transaction, so a draft never moves it (A3).
 * - It is due within the transaction's term; a repayment target is at most the capital deployed.
 * - While open it may be revised, with a reason. Achieved and cancelled are final.
 */
export class Milestone extends AggregateRoot<MilestoneId> {
  private constructor(
    id: MilestoneId,
    private state: State,
    createdAt: Date,
    updatedAt: Date,
  ) {
    super(id, createdAt, updatedAt);
  }

  static set(input: {
    tenantId: string;
    transactionId: string;
    terms: TransactionTerms;
    kind: MilestoneKind;
    title: string;
    description?: string;
    dueDate: string;
    targetVolume?: string;
    targetAmount?: string;
    byUserId: string;
    now: Date;
  }): Milestone {
    const title = input.title.trim();
    if (!title) throw invalid('title', 'This cannot be blank.');
    const target = targetFor(input.kind, input);
    requireWithinTerm(input.dueDate, input.terms);
    requireWithinCapital(target.targetAmount, input.terms);
    const m = new Milestone(
      MilestoneId.create(),
      {
        tenantId: input.tenantId,
        transactionId: input.transactionId,
        kind: input.kind,
        title,
        description: input.description?.trim() || null,
        dueDate: input.dueDate,
        ...target,
        status: 'open',
        achievedByReportId: null,
        achievedByUserId: null,
        achievedAt: null,
        achievementNote: null,
        cancelledByUserId: null,
        cancelledAt: null,
        cancelReason: null,
        createdByUserId: input.byUserId,
      },
      input.now,
      input.now,
    );
    m.addDomainEvent(
      new MilestoneSet(m.id, {
        ...m.base(),
        title,
        description: m.toSnapshot().description,
        dueDate: input.dueDate,
        targetVolume: target.targetVolume,
        targetAmount: target.targetAmount?.toString() ?? null,
        byUserId: input.byUserId,
      }),
    );
    return m;
  }

  static fromPersistence(row: MilestoneSnapshot): Milestone {
    const { id, createdAt, updatedAt, ...state } = row;
    return new Milestone(MilestoneId.fromPersistence(id), state, createdAt, updatedAt);
  }

  get transactionId(): string {
    return this.state.transactionId;
  }

  /** Change an open milestone. Only what differs is recorded; a change of nothing is refused. */
  revise(
    input: {
      title?: string;
      description?: string | null;
      dueDate?: string;
      targetVolume?: string;
      targetAmount?: string;
      reason: string;
    },
    terms: TransactionTerms,
    byUserId: string,
    now: Date,
  ): void {
    this.requireOpen();
    const reason = input.reason.trim();
    if (!reason) throw invalid('reason', 'Say why the milestone changes.');
    if (input.targetVolume !== undefined && this.state.kind !== 'procurement')
      throw notApplicable('targetVolume', this.state.kind);
    if (input.targetAmount !== undefined && this.state.kind !== 'repayment')
      throw notApplicable('targetAmount', this.state.kind);

    const next: State = { ...this.state };
    if (input.title !== undefined) {
      next.title = input.title.trim();
      if (!next.title) throw invalid('title', 'This cannot be blank.');
    }
    if (input.description !== undefined) next.description = input.description?.trim() || null;
    if (input.dueDate !== undefined) next.dueDate = input.dueDate;
    if (input.targetVolume !== undefined) next.targetVolume = canonicalVolume(input.targetVolume);
    if (input.targetAmount !== undefined) next.targetAmount = BigInt(input.targetAmount);
    requireWithinTerm(next.dueDate, terms);
    requireWithinCapital(next.targetAmount, terms);

    const changes: Record<string, { from: string | null; to: string | null }> = {};
    for (const field of ['title', 'description', 'dueDate', 'targetVolume', 'targetAmount'] as const) {
      const from = this.state[field]?.toString() ?? null;
      const to = next[field]?.toString() ?? null;
      if (from !== to) changes[field] = { from, to };
    }
    if (Object.keys(changes).length === 0) throw invalid('title', 'Nothing would change.');
    this.state = next;
    this.touch(now);
    this.addDomainEvent(new MilestoneRevised(this.id, { ...this.base(), changes, reason, byUserId }));
  }

  /**
   * Confirm an activity, citing a published report on this transaction. The caller has checked the
   * report; the database checks it again for every writer.
   */
  achieve(
    report: { id: string; transactionId: string; status: string },
    note: string | undefined,
    byUserId: string,
    now: Date,
  ): void {
    this.requireOpen();
    if (this.state.kind !== 'activity') throw new ApiException('milestone_met_by_data');
    if (report.transactionId !== this.state.transactionId || report.status !== 'published')
      throw invalid('reportId', 'Cite a published report on this transaction.');
    const trimmed = note?.trim() || null;
    this.state = {
      ...this.state,
      status: 'achieved',
      achievedByReportId: report.id,
      achievedByUserId: byUserId,
      achievedAt: now,
      achievementNote: trimmed,
    };
    this.touch(now);
    this.addDomainEvent(
      new MilestoneAchieved(this.id, { ...this.base(), reportId: report.id, note: trimmed, byUserId }),
    );
  }

  cancel(reason: string, byUserId: string, now: Date): void {
    this.requireOpen();
    const trimmed = reason.trim();
    if (!trimmed) throw invalid('reason', 'Say why the milestone no longer applies.');
    this.state = {
      ...this.state,
      status: 'cancelled',
      cancelledByUserId: byUserId,
      cancelledAt: now,
      cancelReason: trimmed,
    };
    this.touch(now);
    this.addDomainEvent(new MilestoneCancelled(this.id, { ...this.base(), reason: trimmed, byUserId }));
  }

  toSnapshot(): MilestoneSnapshot {
    return { id: this.id.value, ...this.state, createdAt: this.createdAt, updatedAt: this.updatedAt };
  }

  private requireOpen(): void {
    if (this.state.status !== 'open')
      throw new ApiException('milestone_not_open', {
        message: `This milestone is ${this.state.status}.`,
        meta: { status: this.state.status },
      });
  }

  private base() {
    return { milestoneId: this.id.value, transactionId: this.state.transactionId, kind: this.state.kind };
  }
}

function targetFor(
  kind: MilestoneKind,
  t: Target,
): { targetVolume: string | null; targetAmount: bigint | null } {
  if (kind === 'procurement') {
    if (t.targetVolume === undefined)
      throw invalid('targetVolume', 'A procurement milestone needs a volume.');
    if (t.targetAmount !== undefined) throw notApplicable('targetAmount', kind);
    return { targetVolume: canonicalVolume(t.targetVolume), targetAmount: null };
  }
  if (kind === 'repayment') {
    if (t.targetAmount === undefined) throw invalid('targetAmount', 'A repayment milestone needs an amount.');
    if (t.targetVolume !== undefined) throw notApplicable('targetVolume', kind);
    return { targetVolume: null, targetAmount: BigInt(t.targetAmount) };
  }
  if (t.targetVolume !== undefined || t.targetAmount !== undefined)
    throw notApplicable(t.targetVolume !== undefined ? 'targetVolume' : 'targetAmount', kind);
  return { targetVolume: null, targetAmount: null };
}

/** `80`, `80.0` and `80.000` are one volume; it is stored and compared in its shortest form. */
function canonicalVolume(v: string): string {
  const [whole, fraction = ''] = v.split('.');
  const digits = fraction.replace(/0+$/, '');
  const integer = whole!.replace(/^0+(?=\d)/, '');
  return digits ? `${integer}.${digits}` : integer;
}

function requireWithinTerm(dueDate: string, terms: TransactionTerms): void {
  if (dueDate < terms.startDate || dueDate > terms.maturityDate)
    throw invalid(
      'dueDate',
      `Set a date between the transaction's start (${terms.startDate}) and maturity (${terms.maturityDate}).`,
    );
}

function requireWithinCapital(amount: bigint | null, terms: TransactionTerms): void {
  if (amount !== null && amount > terms.capitalDeployed)
    throw invalid('targetAmount', 'A repayment milestone cannot exceed the capital deployed.');
}

function notApplicable(field: string, kind: MilestoneKind): ApiException {
  return new ApiException('milestone_target_not_applicable', {
    message: `A ${kind} milestone has no ${field === 'targetVolume' ? 'volume' : 'amount'}.`,
    fields: [{ field, code: 'invalid_value', message: 'Not for this kind of milestone.' }],
  });
}

function invalid(field: string, message: string): ApiException {
  return new ApiException('validation_failed', {
    message: '1 field needs attention.',
    fields: [{ field, code: 'invalid_value', message }],
  });
}
