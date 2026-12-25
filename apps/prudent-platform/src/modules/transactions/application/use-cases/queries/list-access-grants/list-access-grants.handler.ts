import { Injectable } from '@nestjs/common';
import type { AccessGrant } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readAccessGrants } from '../../../../infrastructure/persistence/access-grant-read';
import { readTransactions } from '../../../../infrastructure/persistence/transaction-read';
import { transactionNotFound } from '../../../transaction-access';
import { ListAccessGrantsQuery } from './list-access-grants.query';

@Injectable()
export class ListAccessGrantsHandler implements IUseCase<ListAccessGrantsQuery, AccessGrant[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, transactionId }: ListAccessGrantsQuery): Promise<AccessGrant[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if ((await readTransactions(tx, member, transactionId)).length === 0) throw transactionNotFound();
      return readAccessGrants(tx, member, transactionId);
    });
  }
}
