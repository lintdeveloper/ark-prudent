import { Injectable } from '@nestjs/common';
import type { Membership } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import {
  organizationExists,
  readMemberships,
} from '../../../../infrastructure/persistence/organization-read';
import { MembershipService } from '../../../membership.service';
import { organizationNotFound } from '../../../organization-access';
import { ListMembershipsQuery } from './list-memberships.query';

/** Prudent staff only (the route guard and this check agree). */
@Injectable()
export class ListMembershipsHandler implements IUseCase<ListMembershipsQuery, Membership[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, organizationId }: ListMembershipsQuery): Promise<Membership[]> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      if (member.organization.type !== 'prudent')
        throw new ApiException('forbidden', { message: 'Only Prudent staff can list memberships.' });
      if (!(await organizationExists(tx, organizationId))) throw organizationNotFound();
      return readMemberships(tx, organizationId);
    });
  }
}
