import { Inject, Injectable } from '@nestjs/common';
import type { Membership } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { requirePrudentAdmin } from '../../../../domain/membership';
import {
  type IMembershipRepository,
  MEMBERSHIP_REPOSITORY,
} from '../../../../domain/repositories/membership.repository';
import { MembershipId } from '../../../../domain/value-objects/membership-id';
import { readMembership } from '../../../../infrastructure/persistence/organization-read';
import { MembershipService } from '../../../membership.service';
import { ChangeMembershipCommand } from './change-membership.command';

/**
 * A Prudent administrator suspends, reactivates or ends a membership, or changes its role (ADR-032).
 * Losing access also revokes the person's sessions, in the same transaction.
 */
@Injectable()
export class ChangeMembershipHandler implements IUseCase<ChangeMembershipCommand, Membership> {
  constructor(
    private readonly membership: MembershipService,
    private readonly audit: AuditTrailService,
    @Inject(MEMBERSHIP_REPOSITORY) private readonly memberships: IMembershipRepository,
  ) {}

  execute({ actor, membershipId, change }: ChangeMembershipCommand): Promise<Membership> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      requirePrudentAdmin(member);
      // One membership change per tenant at a time, taken BEFORE any row lock. Without it, two
      // administrators demoting each other each lock their target row and then wait in the
      // last-administrator trigger for the other's: a deadlock, answered 500 (review fix). The
      // trigger remains the arbiter for any other writer.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`memberships:${scope.tenantId}`}))::text AS locked`;
      const m = await this.memberships.findByIdForUpdate(MembershipId.fromString(membershipId), tx);
      if (!m) throw new ApiException('not_found', { message: 'Membership not found.' });
      const by = member.userId;
      if (change.kind === 'role') m.changeRole(change.role, change.reason, by);
      else if (change.kind === 'suspend') m.suspend(change.reason, by);
      else if (change.kind === 'reactivate') m.reactivate(change.reason, by);
      else m.end(change.reason, by);
      if ((await this.memberships.saveInTransaction(m, tx)) === 'last_admin')
        throw new ApiException('membership_last_admin');
      if (!m.grantsAccess) await this.memberships.revokeSessions(m.personId, tx);
      await this.audit.recordEvents(tx, scope, m);
      return (await readMembership(tx, membershipId))!;
    });
  }
}
