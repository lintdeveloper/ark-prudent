import { Injectable } from '@nestjs/common';
import type { Organization } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { readOrganizations } from '../../../../infrastructure/persistence/organization-read';
import { MembershipService } from '../../../membership.service';
import { ListOrganizationsQuery } from './list-organizations.query';

@Injectable()
export class ListOrganizationsHandler implements IUseCase<ListOrganizationsQuery, Organization[]> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: ListOrganizationsQuery): Promise<Organization[]> {
    return this.membership.asMember(actor, (tx, { member }) => readOrganizations(tx, member));
  }
}
