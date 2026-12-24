import { Module } from '@nestjs/common';
import { MembershipService } from './membership.service';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';

@Module({
  controllers: [OrganizationsController],
  providers: [MembershipService, OrganizationsService],
  exports: [MembershipService],
})
export class OrganizationsModule {}
