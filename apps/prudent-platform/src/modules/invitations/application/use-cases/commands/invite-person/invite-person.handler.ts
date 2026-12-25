import { Inject, Injectable } from '@nestjs/common';
import { generateOpaqueToken, hashOpaqueToken } from '@ark-prudent/auth';
import type { Invitation as InvitationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { Invitation } from '../../../../domain/model';
import { type IInvitationRepository, INVITATION_REPOSITORY } from '../../../../domain/repositories';
import {
  existingPerson,
  findOrganization,
  invitationView,
} from '../../../../infrastructure/persistence/invitation-read';
import { InvitationMailer, pendingAlready } from '../../../invitation-mailer';
import { InvitePersonCommand } from './invite-person.command';

/**
 * Invitations are the only way a person gets an account (ADR-013 §7, ADR-018 W1). Someone already in
 * THIS workspace is not re-invited. A login in another tenant is not revealed to this tenant's
 * administrators: such an invitation is created and sent, and its owner, who holds the link, is told
 * at acceptance that the email already has an account.
 */
@Injectable()
export class InvitePersonHandler implements IUseCase<InvitePersonCommand, InvitationView> {
  constructor(
    private readonly memberships: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(INVITATION_REPOSITORY) private readonly repository: IInvitationRepository,
    private readonly mailer: InvitationMailer,
  ) {}

  execute({ actor, input }: InvitePersonCommand): Promise<InvitationView> {
    return this.memberships.asMember(actor, async (tx, { member, scope }) => {
      const org = await findOrganization(tx, input.organizationId);
      if (!org) throw new ApiException('not_found', { message: 'Organization not found.' });
      if (org.status !== 'active')
        throw new ApiException('invalid_party', { message: `That organization is ${org.status}.` });
      const existing = await existingPerson(tx, input.email);
      if (existing === 'member') throw new ApiException('already_member');
      if (existing === 'pending') throw pendingAlready();

      const token = generateOpaqueToken();
      const invitation = Invitation.issue({
        tenantId: actor.tenantId,
        email: input.email,
        displayName: input.displayName,
        organization: org,
        role: input.role,
        tokenHash: hashOpaqueToken(token),
        invitedByUserId: member.userId,
        now: new Date(),
      });
      if (!(await this.repository.createInTransaction(invitation, tx))) throw pendingAlready();
      await this.audit.recordEvents(tx, scope, invitation);
      await this.mailer.queue(tx, invitation, token, org.name, member);
      return invitationView(tx, invitation.id.value);
    });
  }
}
