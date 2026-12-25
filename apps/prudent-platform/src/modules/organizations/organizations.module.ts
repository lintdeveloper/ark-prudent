import { Module } from '@nestjs/common';
import { MembershipService } from './application/membership.service';
import { OrganizationsController } from './presentation/http/controllers/organizations.controller';
import { OrganizationsService } from './organizations.service';

@Module({
  controllers: [OrganizationsController],
  providers: [MembershipService, OrganizationsService],
  exports: [MembershipService],
})
export class OrganizationsModule {}
