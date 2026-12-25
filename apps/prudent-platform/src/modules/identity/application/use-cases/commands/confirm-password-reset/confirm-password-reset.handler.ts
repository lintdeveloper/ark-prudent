import { Inject, Injectable } from '@nestjs/common';
import { isAPIError } from 'better-auth/api';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { type Auth, BETTER_AUTH } from '../../../../infrastructure/better-auth';
import { RateLimiterService } from '../../../../infrastructure/rate-limiter.service';
import { ipLimit } from '../../../session-issuer.service';
import { ConfirmPasswordResetCommand } from './confirm-password-reset.command';

/** Sets the new password, ends every session the account had, and uses the link up. */
@Injectable()
export class ConfirmPasswordResetHandler implements IUseCase<ConfirmPasswordResetCommand, void> {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly limiter: RateLimiterService,
  ) {}

  async execute({ token, password, caller }: ConfirmPasswordResetCommand): Promise<void> {
    await this.limiter.hit(`reset-confirm:ip:${caller.ip}`, ipLimit(this.config));
    try {
      await this.auth.api.resetPassword({ body: { token, newPassword: password } });
    } catch (e) {
      if (isAPIError(e) && e.statusCode === 400) throw new ApiException('reset_link_unavailable');
      throw e;
    }
  }
}
