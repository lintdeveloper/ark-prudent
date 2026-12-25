import { Inject, Injectable } from '@nestjs/common';
import type { OrganizationProfile } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { requirePrudentOperator } from '../../../../domain/membership';
import { Organization } from '../../../../domain/model';
import { type IOrganizationRepository, ORGANIZATION_REPOSITORY } from '../../../../domain/repositories';
import { MembershipService } from '../../../membership.service';
import { organizationProfile, requireWritten } from '../../../organization-writes';
import { CreateOrganizationCommand } from './create-organization.command';

/**
 * Prudent records an investee or investor (assessment §3A). A name very like an existing one is
 * refused until the caller confirms it is a different company; the same CAC registration is
 * refused outright.
 */
@Injectable()
export class CreateOrganizationHandler implements IUseCase<CreateOrganizationCommand, OrganizationProfile> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(ORGANIZATION_REPOSITORY) private readonly organizations: IOrganizationRepository,
  ) {}

  execute({ actor, input }: CreateOrganizationCommand): Promise<OrganizationProfile> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentOperator(member);
      const org = Organization.create({
        tenantId: scope.tenantId,
        type: input.type,
        name: input.name,
        tradingName: input.tradingName,
        country: input.country,
        registrationType: input.registrationType,
        registrationNumber: input.registrationNumber,
        taxId: input.taxId,
        address: input.address,
        contact: input.contact,
        commodities: input.commodities,
        byUserId: member.userId,
        now: new Date(),
      });
      if (!input.confirmDuplicate) {
        const similar = await this.organizations.findSimilarNames(input.name, tx);
        if (similar.length > 0)
          throw new ApiException('organization_possible_duplicate', {
            message: `${similar[0]!.name} is already recorded. If this is a different company, send it again with confirmDuplicate set.`,
            meta: { similar },
          });
      }
      requireWritten(await this.organizations.createInTransaction(org, tx));
      await this.audit.recordEvents(tx, scope, org);
      return organizationProfile(tx, member, org.id.value);
    });
  }
}
