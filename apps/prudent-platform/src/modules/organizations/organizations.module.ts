import { Module } from '@nestjs/common';
import { MembershipService } from './application/membership.service';
import { OrganizationsController } from './presentation/http/controllers/organizations.controller';
import { GetMeHandler } from './application/use-cases/queries/get-me/get-me.handler';
import { ListOrganizationsHandler } from './application/use-cases/queries/list-organizations/list-organizations.handler';
import { GetOrganizationHandler } from './application/use-cases/queries/get-organization/get-organization.handler';
import { ListMembershipsHandler } from './application/use-cases/queries/list-memberships/list-memberships.handler';

import { CreateOrganizationHandler } from './application/use-cases/commands/create-organization/create-organization.handler';
import { UpdateOrganizationHandler } from './application/use-cases/commands/update-organization/update-organization.handler';
import { UpdateOrganizationContactHandler } from './application/use-cases/commands/update-organization-contact/update-organization-contact.handler';
import { VerifyOrganizationHandler } from './application/use-cases/commands/verify-organization/verify-organization.handler';
import { SuspendOrganizationHandler } from './application/use-cases/commands/suspend-organization/suspend-organization.handler';
import { ReactivateOrganizationHandler } from './application/use-cases/commands/reactivate-organization/reactivate-organization.handler';
import { ArchiveOrganizationHandler } from './application/use-cases/commands/archive-organization/archive-organization.handler';
import { ORGANIZATION_REPOSITORY } from './domain/repositories';
import { PrismaOrganizationRepository } from './infrastructure/persistence/prisma-organization.repository';
import { OrganizationProfilesController } from './presentation/http/controllers/organization-profiles.controller';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { ChangeMembershipHandler } from './application/use-cases/commands/change-membership/change-membership.handler';
import { MEMBERSHIP_REPOSITORY } from './domain/repositories/membership.repository';
import { PrismaMembershipRepository } from './infrastructure/persistence/prisma-membership.repository';
import { MembershipsController } from './presentation/http/controllers/memberships.controller';

/** Organizations, memberships and the caller's own identity (ADR-023), one handler per use case. */
@Module({
  imports: [AuditTrailModule],
  controllers: [OrganizationsController, OrganizationProfilesController, MembershipsController],
  providers: [
    MembershipService,
    GetMeHandler,
    ListOrganizationsHandler,
    GetOrganizationHandler,
    ListMembershipsHandler,
    CreateOrganizationHandler,
    UpdateOrganizationHandler,
    UpdateOrganizationContactHandler,
    VerifyOrganizationHandler,
    SuspendOrganizationHandler,
    ReactivateOrganizationHandler,
    ArchiveOrganizationHandler,
    { provide: ORGANIZATION_REPOSITORY, useClass: PrismaOrganizationRepository },
    ChangeMembershipHandler,
    { provide: MEMBERSHIP_REPOSITORY, useClass: PrismaMembershipRepository },
  ],
  exports: [MembershipService],
})
export class OrganizationsModule {}
