import type { AmendTransactionRequest, OrganizationType } from '@ark-prudent/contracts';
import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { Money } from '../../../../domain/value-objects/money.vo';
import { ApiException } from '../../../../infrastructure/api-exception';
import {
  AccessGrantEnded,
  RepaymentRecorded,
  RepaymentReversed,
  TransactionAmended,
  TransactionClosed,
  TransactionOpened,
} from '../events';
import { AccessGrantId, AmendmentId, TransactionId } from '../value-objects';
import { Repayment } from './repayment.entity';

/** An organization as a transaction needs to see it: what it is, and whether it can take part. */
export type Party = { id: string; type: OrganizationType; status: string };

/** The financing investor's contractual access, created with the transaction (ADR-023). */
export type InitialAccessGrant = {
  id: AccessGrantId;
  investorOrgId: string;
  investeeOrgId: string;
  agreementReference: string;
};

/**
 * What else the record holds that a change of terms must not contradict: evidence already filed
 * against the transaction, and the milestones still open on it. Repayments are the aggregate's own.
 */
export type AmendmentContext = {
  hasReport: boolean;
  latestReportPeriodEnd: string | null;
  openMilestones: { title: string; dueDate: string; targetAmount: bigint | null }[];
  investorAccessEnded: boolean;
  /** A party to the transaction that is archived, if any: it owes nothing, for good. */
  archivedParty: string | null;
};

/** Each changed term, old and new, in its wire form (money as subunit digits). */
export type TermChanges = Record<string, { from: string | number; to: string | number }>;

/** A correction or amendment decided by `amend`, for the repository to record with the new terms. */
export type PendingAmendment = {
  id: AmendmentId;
  kind: AmendTransactionRequest['kind'];
  reason: string | null;
  amendmentReference: string | null;
  effectiveDate: string | null;
  changes: TermChanges;
  byUserId: string;
};

/**
 * What else the record holds that closing must not leave behind (ADR-033): the work still open on
 * it, and the investor's active grant, which the closure ends. Read under the transaction's lock.
 */
export type ClosureContext = {
  openMilestones: number;
  unfinishedReports: number;
  openRecommendations: number;
  activeGrant: { id: string; investorOrgId: string } | null;
};

/** A closure decided by `close`, for the repository to write with the grant it ends. */
export type PendingClosure = { reason: string; byUserId: string; grantId: string | null };

/** Terms locked once a report or repayment exists: what was financed, and from when. */
const LOCKED_BY_EVIDENCE = ['commodity', 'unit', 'startDate'] as const;

/** The stored form: what the repository reads and writes. Money is digits in `currency`'s subunit. */
export interface TransactionSnapshot {
  id: string;
  tenantId: string;
  reference: string;
  investeeOrgId: string;
  investorOrgId: string;
  commodity: string;
  unit: string;
  currency: string;
  capitalDeployed: string;
  expectedVolume: string;
  procurementPrice: string;
  projectedSalePrice: string;
  startDate: string;
  maturityDate: string;
  deviationThresholdBps: number;
  /** `closed` is final (ADR-033). */
  status: 'active' | 'closed';
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Transaction aggregate: capital Prudent deployed for one investee, financed by one investor, and
 * the principal repaid against it.
 *
 * The aggregate owns the rules that are true of one transaction, each also backstopped by the
 * database (composite foreign keys, CHECKs, the `principal_repayments_within_principal` trigger):
 * - the investee is an ACTIVE investee and the investor an ACTIVE investor;
 * - maturity is not before the start, and capital deployed is more than zero;
 * - the financing investor's access is created WITH the transaction, so there is no moment when the
 *   transaction exists and its investor cannot see it;
 * - repayments are append-only, and their sum never exceeds the capital deployed. Outstanding
 *   principal is DERIVED from the ledger, never stored;
 * - a repayment is identified by its receipt reference: the same reference with the same amount and
 *   date is the same repayment (a replay); with anything different it is a conflict.
 *
 * It is loaded whole, with its ledger, under the transaction row's lock, so two repayments on one
 * transaction are decided one after the other.
 */
export class Transaction extends AggregateRoot<TransactionId> {
  private readonly _tenantId: string;
  private readonly _reference: string;
  private readonly _investeeOrgId: string;
  private readonly _investorOrgId: string;
  private _commodity: string;
  private _unit: string;
  private readonly _currency: string;
  private _capitalDeployed: Money;
  private _expectedVolume: string;
  private _procurementPrice: Money;
  private _projectedSalePrice: Money;
  private _startDate: string;
  private _maturityDate: string;
  private _deviationThresholdBps: number;
  private _status: 'active' | 'closed';
  private readonly _createdByUserId: string;
  private readonly _ledger: Repayment[];
  private readonly _added: Repayment[] = [];
  private _initialAccessGrant: InitialAccessGrant | null = null;
  private _pendingAmendment: PendingAmendment | null = null;
  private _pendingClosure: PendingClosure | null = null;

  private constructor(
    id: TransactionId,
    props: Omit<
      TransactionSnapshot,
      'id' | 'capitalDeployed' | 'procurementPrice' | 'projectedSalePrice' | 'createdAt' | 'updatedAt'
    > & {
      capitalDeployed: Money;
      procurementPrice: Money;
      projectedSalePrice: Money;
      ledger: Repayment[];
      createdAt?: Date;
      updatedAt?: Date;
    },
  ) {
    super(id, props.createdAt, props.updatedAt);
    this._tenantId = props.tenantId;
    this._reference = props.reference;
    this._investeeOrgId = props.investeeOrgId;
    this._investorOrgId = props.investorOrgId;
    this._commodity = props.commodity;
    this._unit = props.unit;
    this._currency = props.currency;
    this._capitalDeployed = props.capitalDeployed;
    this._expectedVolume = props.expectedVolume;
    this._procurementPrice = props.procurementPrice;
    this._projectedSalePrice = props.projectedSalePrice;
    this._startDate = props.startDate;
    this._maturityDate = props.maturityDate;
    this._deviationThresholdBps = props.deviationThresholdBps;
    this._status = props.status;
    this._createdByUserId = props.createdByUserId;
    this._ledger = props.ledger;
  }

  /** Open a transaction for an investee, financed by an investor, with the investor's access. */
  static open(input: {
    tenantId: string;
    reference: string;
    investee: Party | undefined;
    investor: Party | undefined;
    commodity: string;
    unit: string;
    currency: string;
    capitalDeployed: string;
    expectedVolume: string;
    procurementPrice: string;
    projectedSalePrice: string;
    startDate: string;
    maturityDate: string;
    deviationThresholdBps: number;
    agreementReference: string;
    byUserId: string;
  }): Transaction {
    if (input.maturityDate < input.startDate)
      throw invalidField('maturityDate', 'The maturity date is before the start date.');
    const investee = requireParty(input.investee, 'investee', 'investeeOrganizationId');
    const investor = requireParty(input.investor, 'investor', 'investorOrganizationId');
    const money = (digits: string) => Money.fromDigits(digits, input.currency);
    const capitalDeployed = money(input.capitalDeployed);
    if (capitalDeployed.isZero())
      throw invalidField('capitalDeployed', 'Capital deployed must be more than zero.');

    const transaction = new Transaction(TransactionId.create(), {
      tenantId: input.tenantId,
      reference: input.reference,
      investeeOrgId: investee.id,
      investorOrgId: investor.id,
      commodity: input.commodity,
      unit: input.unit,
      currency: input.currency,
      capitalDeployed,
      expectedVolume: input.expectedVolume,
      procurementPrice: money(input.procurementPrice),
      projectedSalePrice: money(input.projectedSalePrice),
      startDate: input.startDate,
      maturityDate: input.maturityDate,
      deviationThresholdBps: input.deviationThresholdBps,
      status: 'active',
      createdByUserId: input.byUserId,
      ledger: [],
    });
    const grant: InitialAccessGrant = {
      id: AccessGrantId.create(),
      investorOrgId: investor.id,
      investeeOrgId: investee.id,
      agreementReference: input.agreementReference,
    };
    transaction._initialAccessGrant = grant;
    transaction.addDomainEvent(
      new TransactionOpened(transaction.id, {
        transactionId: transaction.id.value,
        reference: input.reference,
        investeeOrganizationId: investee.id,
        investorOrganizationId: investor.id,
        capitalDeployed: capitalDeployed.toString(),
        accessGrantId: grant.id.value,
        agreementReference: input.agreementReference,
        byUserId: input.byUserId,
      }),
    );
    return transaction;
  }

  /** Rebuild from storage. Trusts the rows: the database already enforced the invariants. */
  static fromPersistence(row: TransactionSnapshot, ledger: Repayment[]): Transaction {
    const money = (digits: string) => Money.fromDigits(digits, row.currency);
    return new Transaction(TransactionId.fromPersistence(row.id), {
      ...row,
      capitalDeployed: money(row.capitalDeployed),
      procurementPrice: money(row.procurementPrice),
      projectedSalePrice: money(row.projectedSalePrice),
      ledger: [...ledger],
    });
  }

  get tenantId(): string {
    return this._tenantId;
  }

  get reference(): string {
    return this._reference;
  }

  get currency(): string {
    return this._currency;
  }

  get capitalDeployed(): Money {
    return this._capitalDeployed;
  }

  get status(): 'active' | 'closed' {
    return this._status;
  }

  /** Set only on a transaction just opened: the grant to write with it. */
  get initialAccessGrant(): InitialAccessGrant | null {
    return this._initialAccessGrant;
  }

  /** Repayments less reversals (ADR-034). Never negative: a reversal undoes a repayment once. */
  get principalRepaid(): Money {
    const sum = (entries: Repayment[]) =>
      entries.reduce((s, r) => s.add(r.amount), Money.zero(this._currency));
    const all = this.repayments();
    return sum(all.filter((r) => !r.isReversal)).subtract(sum(all.filter((r) => r.isReversal)));
  }

  get outstandingPrincipal(): Money {
    return this._capitalDeployed.subtract(this.principalRepaid);
  }

  /**
   * Record a principal repayment. Returns the repayment and whether it replays one already recorded
   * under the same reference (in which case nothing is added and no event is raised).
   */
  recordRepayment(input: { reference: string; amount: string; receivedOn: string; byUserId: string }): {
    repayment: Repayment;
    replayed: boolean;
  } {
    this.requireActive();
    const amount = Money.fromDigits(input.amount, this._currency);
    if (amount.isZero()) throw invalidField('amount', 'The amount must be more than zero.');
    const existing = this.repayments().find((r) => r.reference === input.reference);
    if (existing) {
      if (!existing.isSameAs(amount, input.receivedOn))
        throw new ApiException('reference_taken', {
          message: `Reference ${input.reference} is already recorded with a different amount or date.`,
          fields: [{ field: 'reference', code: 'invalid_value', message: 'This reference is already used.' }],
        });
      return { repayment: existing, replayed: true };
    }
    const outstanding = this.outstandingPrincipal;
    if (amount.isGreaterThan(outstanding))
      throw new ApiException('repayment_exceeds_outstanding', {
        message: 'The repayment is more than the outstanding principal.',
        fields: [{ field: 'amount', code: 'too_big', message: 'More than the outstanding principal.' }],
        meta: { outstandingPrincipal: outstanding.toString(), currency: this._currency },
      });

    const repayment = Repayment.record({ ...input, amount });
    this._added.push(repayment);
    this.touch();
    this.addDomainEvent(
      new RepaymentRecorded(this.id, {
        repaymentId: repayment.id.value,
        transactionId: this.id.value,
        amount: amount.toString(),
        receivedOn: input.receivedOn,
        reference: input.reference,
        outstandingPrincipal: this.outstandingPrincipal.toString(),
        byUserId: input.byUserId,
      }),
    );
    return { repayment, replayed: false };
  }

  /**
   * Reverse a repayment recorded in error (ADR-034): a compensating ledger entry for the whole
   * amount, with its own reference and a reason. Nothing is edited or deleted; the outstanding
   * principal rises by the amount. A correct repayment is then recorded again as a new one.
   *
   * Refused on a closed transaction (a reversal never reopens one), for an entry that is itself a
   * reversal, and for a repayment already reversed. Re-sending the same reference for the same
   * repayment replays the original; the same reference for anything else is `reference_taken`.
   * Decided on the ledger loaded under the transaction row's lock, so a reversal and a repayment
   * or closure on the same transaction are decided one after the other.
   */
  reverseRepayment(input: {
    repaymentId: string;
    reference: string;
    reason: string;
    on: string;
    byUserId: string;
  }): { reversal: Repayment; replayed: boolean } {
    this.requireActive();
    const reason = input.reason.trim();
    if (!reason) throw invalidField('reason', 'Say why the repayment is reversed.');
    const entries = this.repayments();
    const target = entries.find((r) => r.id.value === input.repaymentId);
    if (!target) throw new ApiException('not_found', { message: 'Repayment not found on this transaction.' });
    const existing = entries.find((r) => r.reference === input.reference);
    if (existing) {
      if (existing.reverses?.repaymentId === target.id.value) return { reversal: existing, replayed: true };
      throw new ApiException('reference_taken', {
        message: `Reference ${input.reference} is already used on this transaction.`,
        fields: [{ field: 'reference', code: 'invalid_value', message: 'This reference is already used.' }],
      });
    }
    if (target.isReversal)
      throw new ApiException('repayment_not_reversible', {
        message: 'This entry is a reversal; it cannot be reversed. Record the repayment again instead.',
      });
    const earlier = entries.find((r) => r.reverses?.repaymentId === target.id.value);
    if (earlier)
      throw new ApiException('repayment_already_reversed', {
        message: `This repayment was already reversed by ${earlier.reference}.`,
        meta: { reversalId: earlier.id.value, reference: earlier.reference },
      });
    // Dated when it is recorded, and never before the repayment it undoes.
    const receivedOn = input.on < target.receivedOn ? target.receivedOn : input.on;
    const reversal = Repayment.reverse({
      of: target,
      reference: input.reference,
      reason,
      receivedOn,
      byUserId: input.byUserId,
    });
    this._added.push(reversal);
    this.touch();
    this.addDomainEvent(
      new RepaymentReversed(this.id, {
        reversalId: reversal.id.value,
        repaymentId: target.id.value,
        transactionId: this.id.value,
        amount: target.amount.toString(),
        reference: input.reference,
        repaymentReference: target.reference,
        reason,
        outstandingPrincipal: this.outstandingPrincipal.toString(),
        byUserId: input.byUserId,
      }),
    );
    return { reversal, replayed: false };
  }

  /**
   * Change the terms, as a CORRECTION (a data-entry error, with a reason) or an AMENDMENT (a change
   * the parties agreed, with its reference and effective date) (ADR-031). Records old and new for
   * every term that changes; a request that changes nothing is refused. Each rule here is also
   * enforced by `prudent_guard_transaction_update`, which also refuses any change of terms that
   * is not recorded as one of the two.
   *
   * - The investor never changes: a new financier is a transfer, which this platform does not do.
   * - Commodity, unit and start date are fixed once a report or repayment exists.
   * - The term still covers every repayment received, every report period and every open
   *   milestone; capital still covers the principal repaid and every open repayment target.
   */
  amend(request: AmendTransactionRequest, context: AmendmentContext, byUserId: string): PendingAmendment {
    this.requireActive();
    const { investorOrganizationId, ...terms } = request.changes;
    if (investorOrganizationId !== undefined)
      throw new ApiException('transaction_transfer_not_supported', {
        message:
          "A transaction's investor never changes. Financing by another investor is a new transaction, not an amendment.",
        fields: [
          {
            field: 'changes.investorOrganizationId',
            code: 'invalid_value',
            message: 'The investor cannot change.',
          },
        ],
      });
    if (this._pendingAmendment) throw new Error('one amendment per load');

    const money = (digits: string) => Money.fromDigits(digits, this._currency);
    const before = this.terms();
    const next = { ...before };
    if (terms.commodity !== undefined) next.commodity = terms.commodity;
    if (terms.unit !== undefined) next.unit = terms.unit;
    if (terms.capitalDeployed !== undefined) next.capitalDeployed = money(terms.capitalDeployed).toString();
    if (terms.expectedVolume !== undefined) next.expectedVolume = canonicalDecimal(terms.expectedVolume);
    if (terms.procurementPrice !== undefined)
      next.procurementPrice = money(terms.procurementPrice).toString();
    if (terms.projectedSalePrice !== undefined)
      next.projectedSalePrice = money(terms.projectedSalePrice).toString();
    if (terms.startDate !== undefined) next.startDate = terms.startDate;
    if (terms.maturityDate !== undefined) next.maturityDate = terms.maturityDate;
    if (terms.deviationThresholdBps !== undefined) next.deviationThresholdBps = terms.deviationThresholdBps;

    const changes: TermChanges = {};
    for (const key of Object.keys(next) as (keyof typeof next)[])
      if (next[key] !== before[key]) changes[key] = { from: before[key], to: next[key] };
    if (Object.keys(changes).length === 0)
      throw invalidField('changes', 'Nothing would change: every value given is the current one.');

    const locked = LOCKED_BY_EVIDENCE.filter((k) => k in changes);
    const hasRepayment = this.repayments().length > 0;
    if (locked.length > 0 && (context.hasReport || hasRepayment))
      throw new ApiException('transaction_term_locked', {
        message: `The ${locked.join(', ')} ${locked.length > 1 ? 'are' : 'is'} fixed once a ${
          context.hasReport ? 'monitoring report' : 'repayment'
        } exists against the transaction.`,
        fields: locked.map((k) => ({
          field: `changes.${k}`,
          code: 'invalid_value',
          message: 'Fixed once evidence exists.',
        })),
      });

    if (next.maturityDate < next.startDate)
      throw invalidField('changes.maturityDate', 'The maturity date is before the start date.');
    if (next.startDate > before.startDate) {
      const early = context.openMilestones.filter((m) => m.dueDate < next.startDate).sort(byDue)[0];
      if (early)
        throw invalidField(
          'changes.startDate',
          `Milestone "${early.title}" is due on ${early.dueDate}, before the new start date.`,
        );
    }
    if (next.maturityDate < before.maturityDate) {
      const lastRepayment = this.repayments()
        .map((r) => r.receivedOn)
        .sort()
        .at(-1);
      if (lastRepayment && lastRepayment > next.maturityDate)
        throw invalidField(
          'changes.maturityDate',
          `A repayment was received on ${lastRepayment}, after the new maturity date.`,
        );
      if (context.latestReportPeriodEnd && context.latestReportPeriodEnd > next.maturityDate)
        throw invalidField(
          'changes.maturityDate',
          `A monitoring report covers a period ending ${context.latestReportPeriodEnd}, after the new maturity date.`,
        );
      const late = context.openMilestones.filter((m) => m.dueDate > next.maturityDate).sort(byDue)[0];
      if (late)
        throw invalidField(
          'changes.maturityDate',
          `Milestone "${late.title}" is due on ${late.dueDate}, after the new maturity date.`,
        );
    }
    if ('capitalDeployed' in changes) {
      const capital = money(next.capitalDeployed);
      const repaid = this.principalRepaid;
      if (repaid.isGreaterThan(capital))
        throw invalidField(
          'changes.capitalDeployed',
          `Principal of ${repaid.toString()} has already been repaid.`,
        );
      if (capital.isGreaterThan(repaid) && context.investorAccessEnded)
        throw invalidField(
          'changes.capitalDeployed',
          "The investor's access has ended, so the capital cannot reopen an obligation that was settled.",
        );
      if (capital.isGreaterThan(repaid) && context.archivedParty !== null)
        throw new ApiException('organization_archived', {
          message: `${context.archivedParty} is archived, so the capital cannot reopen an obligation it is party to.`,
          fields: [
            { field: 'changes.capitalDeployed', code: 'invalid_value', message: 'A party is archived.' },
          ],
        });
      const over = context.openMilestones
        .filter((m) => m.targetAmount !== null && m.targetAmount > capital.amount)
        .sort((a, b) => (b.targetAmount! > a.targetAmount! ? 1 : -1))[0];
      if (over)
        throw invalidField(
          'changes.capitalDeployed',
          `Repayment milestone "${over.title}" targets more than the new capital.`,
        );
    }

    this._commodity = next.commodity;
    this._unit = next.unit;
    this._capitalDeployed = money(next.capitalDeployed);
    this._expectedVolume = next.expectedVolume;
    this._procurementPrice = money(next.procurementPrice);
    this._projectedSalePrice = money(next.projectedSalePrice);
    this._startDate = next.startDate;
    this._maturityDate = next.maturityDate;
    this._deviationThresholdBps = next.deviationThresholdBps;
    this.touch();

    const amendment: PendingAmendment = {
      id: AmendmentId.create(),
      kind: request.kind,
      reason: request.reason?.trim() ?? null,
      amendmentReference: request.kind === 'amendment' ? request.amendmentReference.trim() : null,
      effectiveDate: request.kind === 'amendment' ? request.effectiveDate : null,
      changes,
      byUserId,
    };
    this._pendingAmendment = amendment;
    this.addDomainEvent(
      new TransactionAmended(this.id, {
        transactionId: this.id.value,
        amendmentId: amendment.id.value,
        kind: amendment.kind,
        reason: amendment.reason,
        amendmentReference: amendment.amendmentReference,
        effectiveDate: amendment.effectiveDate,
        changes,
        byUserId,
      }),
    );
    return amendment;
  }

  /**
   * Close the transaction (ADR-033). Only an active transaction closes, only once its principal is
   * repaid IN FULL — the outstanding amount is derived from the ledger loaded under the
   * transaction's lock, never taken from the request — and only with nothing left open on it: no
   * open milestone, no draft or submitted report, no open recommendation. Closing ends the
   * financing investor's active grant, as an ending BY the closure, so the investor keeps
   * read-only sight of the history. `prudent_guard_transaction_update` enforces every rule again.
   */
  close(input: { reason: string; byUserId: string }, context: ClosureContext): PendingClosure {
    this.requireActive();
    if (this._pendingClosure || this._pendingAmendment || this._added.length > 0)
      throw new Error('a closure is the only change in its load');
    const reason = input.reason.trim();
    if (!reason) throw invalidField('reason', 'Give a reason for closing the transaction.');
    const outstanding = this.outstandingPrincipal;
    if (!outstanding.isZero())
      throw new ApiException('transaction_principal_outstanding', {
        message: `Principal of ${outstanding.toString()} is still outstanding, so the transaction cannot close.`,
        meta: { outstandingPrincipal: outstanding.toString(), currency: this._currency },
      });
    const open = {
      openMilestones: context.openMilestones,
      unfinishedReports: context.unfinishedReports,
      openRecommendations: context.openRecommendations,
    };
    if (open.openMilestones + open.unfinishedReports + open.openRecommendations > 0)
      throw new ApiException('transaction_open_work', {
        message: `The transaction still has ${describeOpenWork(open)}. Finish or cancel it before closing.`,
        meta: open,
      });

    this._status = 'closed';
    this.touch();
    const closure: PendingClosure = {
      reason,
      byUserId: input.byUserId,
      grantId: context.activeGrant?.id ?? null,
    };
    this._pendingClosure = closure;
    this.addDomainEvent(
      new TransactionClosed(this.id, {
        transactionId: this.id.value,
        reason,
        principalRepaid: this.principalRepaid.toString(),
        byUserId: input.byUserId,
      }),
    );
    if (context.activeGrant)
      this.addDomainEvent(
        new AccessGrantEnded(this.id, {
          transactionId: this.id.value,
          accessGrantId: context.activeGrant.id,
          investorOrganizationId: context.activeGrant.investorOrgId,
          endKind: 'transaction_closed',
          reason,
          byUserId: input.byUserId,
        }),
      );
    return closure;
  }

  /** The closure decided since loading, to write with the grant it ends. */
  get pendingClosure(): PendingClosure | null {
    return this._pendingClosure;
  }

  /** A closed transaction is final: nothing is recorded against it again. */
  private requireActive(): void {
    if (this._status === 'closed')
      throw new ApiException('transaction_closed', {
        message: 'The transaction is closed, so nothing more can be recorded against it.',
      });
  }

  /** The correction or amendment made since loading, to record with the new terms. */
  get pendingAmendment(): PendingAmendment | null {
    return this._pendingAmendment;
  }

  /** The terms a correction or amendment may change, in wire form. */
  private terms() {
    return {
      commodity: this._commodity,
      unit: this._unit,
      capitalDeployed: this._capitalDeployed.toString(),
      expectedVolume: canonicalDecimal(this._expectedVolume),
      procurementPrice: this._procurementPrice.toString(),
      projectedSalePrice: this._projectedSalePrice.toString(),
      startDate: this._startDate,
      maturityDate: this._maturityDate,
      deviationThresholdBps: this._deviationThresholdBps,
    };
  }

  /** What changed since loading: the repayments to append. The ledger is never updated in place. */
  newRepayments(): readonly Repayment[] {
    return [...this._added];
  }

  toSnapshot(): TransactionSnapshot {
    return {
      id: this.id.value,
      tenantId: this._tenantId,
      reference: this._reference,
      investeeOrgId: this._investeeOrgId,
      investorOrgId: this._investorOrgId,
      commodity: this._commodity,
      unit: this._unit,
      currency: this._currency,
      capitalDeployed: this._capitalDeployed.toString(),
      expectedVolume: this._expectedVolume,
      procurementPrice: this._procurementPrice.toString(),
      projectedSalePrice: this._projectedSalePrice.toString(),
      startDate: this._startDate,
      maturityDate: this._maturityDate,
      deviationThresholdBps: this._deviationThresholdBps,
      status: this._status,
      createdByUserId: this._createdByUserId,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  private repayments(): Repayment[] {
    return [...this._ledger, ...this._added];
  }
}

function describeOpenWork(o: {
  openMilestones: number;
  unfinishedReports: number;
  openRecommendations: number;
}) {
  const parts: string[] = [];
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  if (o.openMilestones) parts.push(n(o.openMilestones, 'open milestone', 'open milestones'));
  if (o.unfinishedReports) parts.push(n(o.unfinishedReports, 'unfinished report', 'unfinished reports'));
  if (o.openRecommendations)
    parts.push(n(o.openRecommendations, 'open recommendation', 'open recommendations'));
  return parts.join(', ');
}

const byDue = (a: { dueDate: string }, b: { dueDate: string }) => a.dueDate.localeCompare(b.dueDate);

/** A decimal without insignificant zeros: "1000.500" and "1000.5" are one volume. */
function canonicalDecimal(v: string): string {
  const [whole, fraction = ''] = v.split('.');
  const digits = fraction.replace(/0+$/, '');
  const integer = whole!.replace(/^0+(?=\d)/, '');
  return digits ? `${integer}.${digits}` : integer;
}

function requireParty(party: Party | undefined, type: 'investee' | 'investor', field: string): Party {
  if (!party || party.type !== type || party.status !== 'active')
    throw new ApiException('invalid_party', {
      message: `That organization is not an active ${type}.`,
      fields: [{ field, code: 'invalid_value', message: `Not an active ${type}.` }],
    });
  return party;
}

function invalidField(field: string, message: string): ApiException {
  return new ApiException('validation_failed', {
    message: '1 field needs attention.',
    fields: [{ field, code: 'invalid_value', message }],
  });
}
