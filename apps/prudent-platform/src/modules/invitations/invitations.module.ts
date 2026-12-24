import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { IdentityModule } from '../identity/identity.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { InvitationRepository } from './invitation.repository';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';

@Module({
  imports: [IdentityModule, OrganizationsModule, AuditTrailModule],
  controllers: [InvitationsController],
  providers: [InvitationsService, InvitationRepository],
})
export class InvitationsModule {}
