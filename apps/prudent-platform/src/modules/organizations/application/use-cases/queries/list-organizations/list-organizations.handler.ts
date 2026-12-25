import { Injectable } from '@nestjs/common';
import type { OrganizationProfile } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { readOrganizations } from '../../../../infrastructure/persistence/organization-read';
import { MembershipService } from '../../../membership.service';
import { ListOrganizationsQuery } from './list-organizations.query';

@Injectable()
export class ListOrganizationsHandler implements IUseCase<ListOrganizationsQuery, OrganizationProfile[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, filter }: ListOrganizationsQuery): Promise<OrganizationProfile[]> {
    return this.membership.asMember(actor, (tx, { member }) => readOrganizations(tx, member, filter));
  }
}
