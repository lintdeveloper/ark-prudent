import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { IdentityModule } from '../identity/identity.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { INVITATION_REPOSITORY } from './domain/repositories';
import { PrismaInvitationRepository } from './infrastructure/persistence/prisma-invitation.repository';
import { InvitationsController } from './presentation/http/controllers/invitations.controller';
import { InvitationsService } from './invitations.service';

@Module({
  imports: [IdentityModule, OrganizationsModule, AuditTrailModule],
  controllers: [InvitationsController],
  providers: [InvitationsService, { provide: INVITATION_REPOSITORY, useClass: PrismaInvitationRepository }],
})
export class InvitationsModule {}
