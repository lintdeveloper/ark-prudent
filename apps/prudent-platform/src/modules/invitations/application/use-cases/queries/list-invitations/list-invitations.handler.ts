import { Injectable } from '@nestjs/common';
import type { Invitation as InvitationView } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import { readInvitations } from '../../../../infrastructure/persistence/invitation-read';
import { ListInvitationsQuery } from './list-invitations.query';

@Injectable()
export class ListInvitationsHandler implements IUseCase<ListInvitationsQuery, InvitationView[]> {
  constructor(private readonly memberships: MembershipService) {}

  execute({ actor, status }: ListInvitationsQuery): Promise<InvitationView[]> {
    return this.memberships.asMember(actor, (tx) => readInvitations(tx, { status }));
  }
}
