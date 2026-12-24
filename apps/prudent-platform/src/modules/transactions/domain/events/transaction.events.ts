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
