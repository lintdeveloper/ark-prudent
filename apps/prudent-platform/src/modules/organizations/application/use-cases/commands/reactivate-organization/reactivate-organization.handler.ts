import { Inject, Injectable } from '@nestjs/common';
import type { OrganizationProfile } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { requirePrudentAdmin } from '../../../../domain/membership';
import { type IOrganizationRepository, ORGANIZATION_REPOSITORY } from '../../../../domain/repositories';
import { OrganizationId } from '../../../../domain/value-objects';
import { MembershipService } from '../../../membership.service';
import { organizationNotFound } from '../../../organization-access';
import { organizationProfile, requireWritten } from '../../../organization-writes';
import { ReactivateOrganizationCommand } from './reactivate-organization.command';

/** Reactivate a suspended organization. */
@Injectable()
export class ReactivateOrganizationHandler implements IUseCase<
  ReactivateOrganizationCommand,
  OrganizationProfile
> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(ORGANIZATION_REPOSITORY) private readonly organizations: IOrganizationRepository,
  ) {}

  execute(command: ReactivateOrganizationCommand): Promise<OrganizationProfile> {
    return this.membership.asMember(command.actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      const org = await this.organizations.findByIdForUpdate(
        OrganizationId.fromString(command.organizationId),
        tx,
      );
      if (!org) throw organizationNotFound();
      org.reactivate(command.reason, member.userId, new Date());
      requireWritten(await this.organizations.saveInTransaction(org, tx));
      await this.audit.recordEvents(tx, scope, org);
      return organizationProfile(tx, member, org.id.value);
    });
  }
}
