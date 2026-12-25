import { Injectable } from '@nestjs/common';
import type { OrganizationProfile } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { readOrganizations } from '../../../../infrastructure/persistence/organization-read';
import { MembershipService } from '../../../membership.service';
import { organizationNotFound } from '../../../organization-access';
import { GetOrganizationQuery } from './get-organization.query';

@Injectable()
export class GetOrganizationHandler implements IUseCase<GetOrganizationQuery, OrganizationProfile> {
  constructor(private readonly membership: MembershipService) {}

  async execute({ actor, organizationId }: GetOrganizationQuery): Promise<OrganizationProfile> {
    const [org] = await this.membership.asMember(actor, (tx, { member }) =>
      readOrganizations(tx, member, { id: organizationId }),
    );
    if (!org) throw organizationNotFound();
    return org;
  }
}
