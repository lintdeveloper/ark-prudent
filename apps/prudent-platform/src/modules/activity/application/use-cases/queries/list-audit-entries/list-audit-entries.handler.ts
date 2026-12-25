import { Injectable } from '@nestjs/common';
import type { AuditEntry } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { requirePrudentAdmin } from '../../../../../organizations/domain/membership';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readAuditEntries } from '../../../../infrastructure/persistence/activity-read';
import { ListAuditEntriesQuery } from './list-audit-entries.query';

/** The tenant's audit trail, a page at a time, for Prudent's administrators. */
@Injectable()
export class ListAuditEntriesHandler implements IUseCase<
  ListAuditEntriesQuery,
  { entries: AuditEntry[]; more: boolean }
> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, page }: ListAuditEntriesQuery) {
    return this.membership.asMember(actor, (tx, { member }) => {
      requirePrudentAdmin(member);
      return readAuditEntries(tx, page);
    });
  }
}
