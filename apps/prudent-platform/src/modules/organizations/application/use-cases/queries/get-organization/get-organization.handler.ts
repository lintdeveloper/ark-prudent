import { Injectable } from '@nestjs/common';
import type { Organization } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { readOrganizations } from '../../../../infrastructure/persistence/organization-read';
import { MembershipService } from '../../../membership.service';
import { organizationNotFound } from '../../../organization-access';
import { GetOrganizationQuery } from './get-organization.query';

@Injectable()
export class GetOrganizationHandler implements IUseCase<GetOrganizationQuery, Organization> {
  constructor(private readonly membership: MembershipService) {}

  async execute({ actor, organizationId }: GetOrganizationQuery): Promise<Organization> {
    const [org] = await this.membership.asMember(actor, (tx, { member }) =>
      readOrganizations(tx, member, organizationId),
    );
    if (!org) throw organizationNotFound();
    return org;
  }
}
