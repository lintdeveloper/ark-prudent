import { Injectable } from '@nestjs/common';
import type { Me } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../membership.service';
import { GetMeQuery } from './get-me.query';

/** The caller's user, organization and role, resolved from the database on every request. */
@Injectable()
export class GetMeHandler implements IUseCase<GetMeQuery, Me> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: GetMeQuery): Promise<Me> {
    return this.membership.asMember(actor, (_tx, { member }) =>
      Promise.resolve({
        user: { id: member.userId, displayName: member.displayName },
        organization: member.organization,
        role: member.role,
      }),
    );
  }
}
