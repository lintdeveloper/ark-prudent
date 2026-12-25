import { DomainEvent } from '../../../../domain/base/domain-event.base';
import type { TransactionId } from '../value-objects';

/** A transaction was opened, with its financing investor's access. Recorded as `transaction.created`. */
export class TransactionOpened extends DomainEvent<
  TransactionId,
  {
    transactionId: string;
    reference: string;
    investeeOrganizationId: string;
    investorOrganizationId: string;
    capitalDeployed: string;
    accessGrantId: string;
    agreementReference: string;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'transaction.created';
  }
}

/** A principal repayment was appended to the ledger. Never raised for a replay. */
export class RepaymentRecorded extends DomainEvent<
  TransactionId,
  {
    repaymentId: string;
    transactionId: string;
    amount: string;
    receivedOn: string;
    reference: string;
    outstandingPrincipal: string;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'repayment.recorded';
  }
}

/** A repayment recorded in error was reversed by a compensating entry (ADR-034). */
export class RepaymentReversed extends DomainEvent<
  TransactionId,
  {
    reversalId: string;
    repaymentId: string;
    transactionId: string;
    amount: string;
    reference: string;
    repaymentReference: string;
    reason: string;
    outstandingPrincipal: string;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'repayment.reversed';
  }
}

/** The terms changed, as a correction or an amendment (ADR-031): every changed term, old and new. */
export class TransactionAmended extends DomainEvent<
  TransactionId,
  {
    transactionId: string;
    amendmentId: string;
    kind: string;
    reason: string | null;
    amendmentReference: string | null;
    effectiveDate: string | null;
    changes: Record<string, { from: string | number; to: string | number }>;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'transaction.amended';
  }
}

/** The transaction closed (ADR-033): principal repaid, nothing left open. Final. */
export class TransactionClosed extends DomainEvent<
  TransactionId,
  {
    transactionId: string;
    reason: string;
    principalRepaid: string;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'transaction.closed';
  }
}

/**
 * The financing investor's access grant ended. Raised by a closure (`endKind: transaction_closed`),
 * after which the investor keeps read-only sight of the closed transaction (ADR-033).
 */
export class AccessGrantEnded extends DomainEvent<
  TransactionId,
  {
    transactionId: string;
    accessGrantId: string;
    investorOrganizationId: string;
    endKind: 'transaction_closed';
    reason: string;
    byUserId: string;
  }
> {
  getEventName(): string {
    return 'access_grant.ended';
  }
}
