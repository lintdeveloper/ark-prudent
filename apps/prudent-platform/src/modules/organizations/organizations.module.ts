import { Module } from '@nestjs/common';
import { MembershipService } from './application/membership.service';
import { OrganizationsController } from './presentation/http/controllers/organizations.controller';
import { GetMeHandler } from './application/use-cases/queries/get-me/get-me.handler';
import { ListOrganizationsHandler } from './application/use-cases/queries/list-organizations/list-organizations.handler';
import { GetOrganizationHandler } from './application/use-cases/queries/get-organization/get-organization.handler';
import { ListMembershipsHandler } from './application/use-cases/queries/list-memberships/list-memberships.handler';

/** Organizations, memberships and the caller's own identity (ADR-023), one handler per use case. */
@Module({
  controllers: [OrganizationsController],
  providers: [
    MembershipService,
    GetMeHandler,
    ListOrganizationsHandler,
    GetOrganizationHandler,
    ListMembershipsHandler,
  ],
  exports: [MembershipService],
})
export class OrganizationsModule {}
