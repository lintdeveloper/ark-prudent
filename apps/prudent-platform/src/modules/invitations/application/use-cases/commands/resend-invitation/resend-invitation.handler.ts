import { Inject, Injectable } from '@nestjs/common';
import { generateOpaqueToken, hashOpaqueToken } from '@ark-prudent/auth';
import type { Invitation as InvitationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { type IInvitationRepository, INVITATION_REPOSITORY } from '../../../../domain/repositories';
import { InvitationId } from '../../../../domain/value-objects';
import { findOrganization, invitationView } from '../../../../infrastructure/persistence/invitation-read';
import { InvitationMailer, invitationNotFound } from '../../../invitation-mailer';
import { ResendInvitationCommand } from './resend-invitation.command';

/** A fresh link and a fresh expiry; the previous link stops working. */
@Injectable()
export class ResendInvitationHandler implements IUseCase<ResendInvitationCommand, InvitationView> {
  constructor(
    private readonly memberships: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(INVITATION_REPOSITORY) private readonly repository: IInvitationRepository,
    private readonly mailer: InvitationMailer,
  ) {}

  execute({ actor, invitationId }: ResendInvitationCommand): Promise<InvitationView> {
    return this.memberships.asMember(actor, async (tx, { member, scope }) => {
      const invitation = await this.repository.findByIdForUpdate(InvitationId.fromString(invitationId), tx);
      if (!invitation) throw invitationNotFound();
      const token = generateOpaqueToken();
      invitation.resend(hashOpaqueToken(token), member.userId, new Date());
      await this.repository.saveInTransaction(invitation, tx);
      await this.audit.recordEvents(tx, scope, invitation);
      const org = await findOrganization(tx, invitation.toSnapshot().organizationId);
      await this.mailer.queue(tx, invitation, token, org?.name ?? '', member);
      return invitationView(tx, invitationId);
    });
  }
}
