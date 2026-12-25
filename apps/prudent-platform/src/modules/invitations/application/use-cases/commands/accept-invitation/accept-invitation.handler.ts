import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { hashOpaqueToken, hashPassword } from '@ark-prudent/auth';
import type { Session } from '@ark-prudent/contracts';
import { type DatabaseClient, tenantScope, withTenantTx } from '@ark-prudent/database';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { DATABASE } from '../../../../../../infrastructure/database.module';
import { AuditTrailService } from '../../../../../audit/application/audit-trail.service';
import { SessionIssuer, ipLimit } from '../../../../../identity/application/session-issuer.service';
import { RateLimiterService } from '../../../../../identity/infrastructure/rate-limiter.service';
import { acceptInTransaction } from '../../../../infrastructure/persistence/invitation-acceptance';
import { previewByTokenHash } from '../../../../infrastructure/persistence/invitation-read';
import { invitationUnavailable } from '../../../invitation-mailer';
import { AcceptInvitationCommand } from './accept-invitation.command';

/**
 * Accept: create the login, the user and the membership and consume the invitation in ONE database
 * transaction, then sign in. Better Auth's tables are in our database, so the login is written in
 * the same transaction rather than through its adapter: two people racing the same link cannot both
 * succeed, and a failure leaves neither a login without a membership nor a used invitation.
 */
@Injectable()
export class AcceptInvitationHandler implements IUseCase<AcceptInvitationCommand, Session> {
  constructor(
    @Inject(DATABASE) private readonly db: DatabaseClient,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly audit: AuditTrailService,
    private readonly limiter: RateLimiterService,
    private readonly sessions: SessionIssuer,
  ) {}

  async execute({ token, password, caller }: AcceptInvitationCommand): Promise<Session> {
    await this.limiter.hit(`invitation:ip:${caller.ip}`, ipLimit(this.config));
    const tokenHash = hashOpaqueToken(token);
    const found = await previewByTokenHash(this.db, tokenHash);
    if (!found) throw invitationUnavailable();
    const passwordHash = await hashPassword(password);
    const authUserId = randomUUID();

    await withTenantTx(this.db, tenantScope(found.tenant_id), async (tx) => {
      const accepted = await acceptInTransaction(tx, {
        tokenHash,
        authUserId,
        tenantId: found.tenant_id,
        email: found.email,
        displayName: found.display_name,
        passwordHash,
      });
      if (accepted === 'unavailable') throw invitationUnavailable();
      if (accepted === 'already_member')
        throw new ApiException('already_member', {
          message: 'This email already has an account. Sign in instead, or ask Prudent for help.',
        });
      await this.audit.record(tx, tenantScope(found.tenant_id), 'invitation.accepted', {
        invitationId: accepted.invitation_id,
        userId: accepted.user_id,
        membershipId: accepted.membership_id,
      });
    });
    return this.sessions.openSession(found.email, password, caller);
  }
}
