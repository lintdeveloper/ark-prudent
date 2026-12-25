import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { EMAIL_EVENT_TYPES, type EmailRequestedPayload } from '@ark-prudent/contracts';
import { type Tx, enqueueOutboxEvent } from '@ark-prudent/database';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../config/config';
import { ApiException } from '../../../infrastructure/api-exception';
import { portalUrlFor } from '../../identity/infrastructure/portal-urls';
import type { Member } from '../../organizations/domain/membership';
import type { Invitation } from '../domain/model';

export const invitationUnavailable = () => new ApiException('invitation_unavailable');
export const invitationNotFound = () => new ApiException('not_found', { message: 'Invitation not found.' });
export const pendingAlready = () =>
  new ApiException('invitation_pending', {
    message: 'This person already has a pending invitation. Resend it instead.',
  });

/**
 * Queues the invitation email in the outbox, in the caller's transaction: the email is sent only
 * if the invitation commits, and the worker delivers it at least once.
 */
@Injectable()
export class InvitationMailer {
  constructor(@Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig) {}

  async queue(tx: Tx, invitation: Invitation, token: string, organizationName: string, by: Member) {
    const s = invitation.toSnapshot();
    const payload: EmailRequestedPayload = {
      to: s.email,
      displayName: s.displayName,
      link: `${portalUrlFor(this.config, s.organizationType)}/invite?token=${encodeURIComponent(token)}`,
      organizationName,
      invitedBy: by.displayName,
      expiresAt: s.expiresAt.toISOString(),
    };
    await enqueueOutboxEvent(tx, {
      id: randomUUID(),
      type: EMAIL_EVENT_TYPES.invitation,
      schemaVersion: 1,
      tenantId: s.tenantId,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      actor: { kind: 'user', id: by.userId },
      payload,
    });
  }
}
