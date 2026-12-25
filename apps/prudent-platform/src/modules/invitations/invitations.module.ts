import { Module } from '@nestjs/common';
import { AuditTrailModule } from '../audit/audit-trail.module';
import { IdentityModule } from '../identity/identity.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { INVITATION_REPOSITORY } from './domain/repositories';
import { PrismaInvitationRepository } from './infrastructure/persistence/prisma-invitation.repository';
import { InvitationsController } from './presentation/http/controllers/invitations.controller';
import { InvitationMailer } from './application/invitation-mailer';
import { InvitePersonHandler } from './application/use-cases/commands/invite-person/invite-person.handler';
import { ResendInvitationHandler } from './application/use-cases/commands/resend-invitation/resend-invitation.handler';
import { RevokeInvitationHandler } from './application/use-cases/commands/revoke-invitation/revoke-invitation.handler';
import { AcceptInvitationHandler } from './application/use-cases/commands/accept-invitation/accept-invitation.handler';
import { ListInvitationsHandler } from './application/use-cases/queries/list-invitations/list-invitations.handler';
import { PreviewInvitationHandler } from './application/use-cases/queries/preview-invitation/preview-invitation.handler';

/** Invitations: the only way a person gets an account (ADR-013 §7, ADR-018 W1–W3). One handler per use case. */
@Module({
  imports: [IdentityModule, OrganizationsModule, AuditTrailModule],
  controllers: [InvitationsController],
  providers: [
    InvitationMailer,
    InvitePersonHandler,
    ResendInvitationHandler,
    RevokeInvitationHandler,
    AcceptInvitationHandler,
    ListInvitationsHandler,
    PreviewInvitationHandler,
    { provide: INVITATION_REPOSITORY, useClass: PrismaInvitationRepository },
  ],
})
export class InvitationsModule {}
