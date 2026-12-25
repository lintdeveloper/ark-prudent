import { Inject, Injectable } from '@nestjs/common';
import type { OrganizationProfile } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { type IOrganizationRepository, ORGANIZATION_REPOSITORY } from '../../../../domain/repositories';
import { OrganizationId } from '../../../../domain/value-objects';
import { MembershipService } from '../../../membership.service';
import { organizationNotFound } from '../../../organization-access';
import { organizationProfile, requireWritten } from '../../../organization-writes';
import { UpdateOrganizationContactCommand } from './update-organization-contact.command';

/** A member keeps its own organization's contact details current (NDPA s.24(1)(e)). Only its own: another organization it can see is a 403, one it cannot see a 404. */
@Injectable()
export class UpdateOrganizationContactHandler implements IUseCase<
  UpdateOrganizationContactCommand,
  OrganizationProfile
> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(ORGANIZATION_REPOSITORY) private readonly organizations: IOrganizationRepository,
  ) {}

  execute(command: UpdateOrganizationContactCommand): Promise<OrganizationProfile> {
    return this.membership.asMember(command.actor, async (tx, { member, scope }) => {
      if (command.organizationId.toLowerCase() !== member.organization.id.toLowerCase()) {
        await organizationProfile(tx, member, command.organizationId);
        throw new ApiException('forbidden', {
          message: "Only your own organization's contact details can be changed here.",
        });
      }
      const org = await this.organizations.findByIdForUpdate(
        OrganizationId.fromString(command.organizationId),
        tx,
      );
      if (!org) throw organizationNotFound();
      org.updateContact(command.contact, member.userId, new Date());
      requireWritten(await this.organizations.saveInTransaction(org, tx));
      await this.audit.recordEvents(tx, scope, org);
      return organizationProfile(tx, member, org.id.value);
    });
  }
}
