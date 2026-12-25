import type { ActorContext } from '@ark-prudent/auth';
import type { ChangeMembershipRequest } from '@ark-prudent/contracts';

/** One of: suspend, reactivate, end, or a new role. */
export type MembershipChange =
  { kind: 'suspend' | 'reactivate' | 'end'; reason: string } | ({ kind: 'role' } & ChangeMembershipRequest);

export class ChangeMembershipCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly membershipId: string,
    public readonly change: MembershipChange,
  ) {}
}
