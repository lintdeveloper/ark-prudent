import { Inject, Injectable } from '@nestjs/common';
import type { OrganizationProfile } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { requirePrudentAdmin } from '../../../../domain/membership';
import { type IOrganizationRepository, ORGANIZATION_REPOSITORY } from '../../../../domain/repositories';
import {
  type IMembershipRepository,
  MEMBERSHIP_REPOSITORY,
} from '../../../../domain/repositories/membership.repository';
import { OrganizationId } from '../../../../domain/value-objects';
import { MembershipService } from '../../../membership.service';
import { organizationNotFound } from '../../../organization-access';
import { organizationProfile, requireWritten } from '../../../organization-writes';
import { ArchiveOrganizationCommand } from './archive-organization.command';

/** Archive: read-only for good, kept on every past transaction. Refused while anything it is party to is still owed. */
@Injectable()
export class ArchiveOrganizationHandler implements IUseCase<ArchiveOrganizationCommand, OrganizationProfile> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(ORGANIZATION_REPOSITORY) private readonly organizations: IOrganizationRepository,
    @Inject(MEMBERSHIP_REPOSITORY) private readonly memberships: IMembershipRepository,
  ) {}

  execute(command: ArchiveOrganizationCommand): Promise<OrganizationProfile> {
    return this.membership.asMember(command.actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      const org = await this.organizations.findByIdForUpdate(
        OrganizationId.fromString(command.organizationId),
        tx,
      );
      if (!org) throw organizationNotFound();
      const owes = await this.organizations.owesPrincipal(org.id, tx);
      org.archive(owes, command.reason, member.userId, new Date());
      requireWritten(await this.organizations.saveInTransaction(org, tx));
      // Its members lose access now, not at their next request's membership check (S1/session-21).
      await this.memberships.revokeOrganizationSessions(org.id.value, tx);
      await this.audit.recordEvents(tx, scope, org);
      return organizationProfile(tx, member, org.id.value);
    });
  }
}
