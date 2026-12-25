import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { EMAIL_EVENT_TYPES, type EmailRequestedPayload, type OrganizationType } from '@ark-prudent/contracts';
import { type DatabaseClient, enqueueOutboxEvent, tenantScope, withTenantTx } from '@ark-prudent/database';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../config/config';
import { DATABASE } from '../../../infrastructure/database.module';
import { portalUrlFor } from './portal-urls';

export const RESET_LINK_TTL_SECONDS = 60 * 60;

/**
 * Better Auth's `sendResetPassword` hook. It does not send anything: it queues the email in the
 * transactional outbox for the worker, so the request is answered without waiting on a mail server.
 * The link goes to the portal for the person's organization type. Someone with no membership gets no
 * email, because there is no portal they could use.
 */
@Injectable()
export class PasswordResetMailer {
  private readonly logger = new Logger(PasswordResetMailer.name);

  constructor(
    @Inject(DATABASE) private readonly db: DatabaseClient,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  async queue(
    user: { id: string; email: string; name: string; tenantId?: unknown },
    token: string,
  ): Promise<void> {
    if (typeof user.tenantId !== 'string') return;
    const scope = tenantScope(user.tenantId);
    await withTenantTx(this.db, scope, async (tx) => {
      // The membership records its organization's type, so the portal is known without reading
      // organizations, which (since S1/session-21) show nothing without an organization scope.
      // Eligibility was decided before the token existed (AuthAccessPolicy.mayIssueResetLink).
      const [row] = await tx.$queryRaw<{ type: OrganizationType }[]>`
        SELECT m.organization_type AS type FROM users u
          JOIN organization_memberships m ON m.user_id = u.id
         WHERE u.external_id = ${user.id} AND m.status = 'active'`;
      if (!row) {
        this.logger.warn(
          { authUserId: user.id },
          'password reset requested for an account with no membership',
        );
        return;
      }
      const payload: EmailRequestedPayload = {
        to: user.email,
        displayName: user.name,
        link: `${portalUrlFor(this.config, row.type)}/reset?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(Date.now() + RESET_LINK_TTL_SECONDS * 1000).toISOString(),
      };
      await enqueueOutboxEvent(tx, {
        id: randomUUID(),
        type: EMAIL_EVENT_TYPES.passwordReset,
        schemaVersion: 1,
        tenantId: user.tenantId as string,
        occurredAt: new Date().toISOString(),
        correlationId: randomUUID(),
        actor: { kind: 'system', id: 'password-reset' },
        payload,
      });
    });
  }
}
