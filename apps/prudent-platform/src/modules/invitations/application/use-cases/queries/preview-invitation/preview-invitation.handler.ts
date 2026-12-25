import { Inject, Injectable } from '@nestjs/common';
import { hashOpaqueToken } from '@ark-prudent/auth';
import type { InvitationPreview } from '@ark-prudent/contracts';
import type { DatabaseClient } from '@ark-prudent/database';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import { DATABASE } from '../../../../../../infrastructure/database.module';
import { ipLimit } from '../../../../../identity/application/session-issuer.service';
import { RateLimiterService } from '../../../../../identity/infrastructure/rate-limiter.service';
import { previewByTokenHash } from '../../../../infrastructure/persistence/invitation-read';
import { invitationUnavailable } from '../../../invitation-mailer';
import { PreviewInvitationQuery } from './preview-invitation.query';

/** What the set-password page shows. Every unusable link gets the same 410. */
@Injectable()
export class PreviewInvitationHandler implements IUseCase<PreviewInvitationQuery, InvitationPreview> {
  constructor(
    @Inject(DATABASE) private readonly db: DatabaseClient,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly limiter: RateLimiterService,
  ) {}

  async execute({ token, caller }: PreviewInvitationQuery): Promise<InvitationPreview> {
    await this.limiter.hit(`invitation:ip:${caller.ip}`, ipLimit(this.config));
    const row = await previewByTokenHash(this.db, hashOpaqueToken(token));
    if (!row) throw invitationUnavailable();
    return {
      email: row.email,
      displayName: row.display_name,
      organization: { name: row.organization_name, type: row.organization_type },
      role: row.role,
      expiresAt: row.expires_at.toISOString(),
    };
  }
}
