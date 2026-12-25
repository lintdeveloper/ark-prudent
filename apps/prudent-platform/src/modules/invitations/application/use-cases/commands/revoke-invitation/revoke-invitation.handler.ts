import { Inject, Injectable } from '@nestjs/common';
import type { Invitation as InvitationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { type IInvitationRepository, INVITATION_REPOSITORY } from '../../../../domain/repositories';
import { InvitationId } from '../../../../domain/value-objects';
import { invitationView } from '../../../../infrastructure/persistence/invitation-read';
import { invitationNotFound } from '../../../invitation-mailer';
import { RevokeInvitationCommand } from './revoke-invitation.command';

@Injectable()
export class RevokeInvitationHandler implements IUseCase<RevokeInvitationCommand, InvitationView> {
  constructor(
    private readonly memberships: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(INVITATION_REPOSITORY) private readonly repository: IInvitationRepository,
  ) {}

  execute({ actor, invitationId }: RevokeInvitationCommand): Promise<InvitationView> {
    return this.memberships.asMember(actor, async (tx, { member, scope }) => {
      const invitation = await this.repository.findByIdForUpdate(InvitationId.fromString(invitationId), tx);
      if (!invitation) throw invitationNotFound();
      invitation.revoke(member.userId, new Date());
      await this.repository.saveInTransaction(invitation, tx);
      await this.audit.recordEvents(tx, scope, invitation);
      return invitationView(tx, invitationId);
    });
  }
}
