import type { OrganizationType } from '@ark-prudent/contracts';
import { AggregateRoot } from '../../../../domain/base/aggregate-root.base';
import { Money } from '../../../../domain/value-objects/money.vo';
import { ApiException } from '../../../../infrastructure/api-exception';
import { RepaymentRecorded, TransactionOpened } from '../events';
import { AccessGrantId, TransactionId } from '../value-objects';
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
  private readonly _commodity: string;
  private readonly _unit: string;
  private readonly _currency: string;
  private readonly _capitalDeployed: Money;
  private readonly _expectedVolume: string;
  private readonly _procurementPrice: Money;
  private readonly _projectedSalePrice: Money;
  private readonly _startDate: string;
  private readonly _maturityDate: string;
  private readonly _deviationThresholdBps: number;
  private readonly _createdByUserId: string;
  private readonly _ledger: Repayment[];
  private readonly _added: Repayment[] = [];
  private _initialAccessGrant: InitialAccessGrant | null = null;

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

  /** Set only on a transaction just opened: the grant to write with it. */
  get initialAccessGrant(): InitialAccessGrant | null {
    return this._initialAccessGrant;
  }

  get principalRepaid(): Money {
    return this.repayments().reduce((sum, r) => sum.add(r.amount), Money.zero(this._currency));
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
      createdByUserId: this._createdByUserId,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  private repayments(): Repayment[] {
    return [...this._ledger, ...this._added];
  }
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
