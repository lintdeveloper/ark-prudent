import { Inject, Injectable } from '@nestjs/common';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import { type Auth, BETTER_AUTH } from '../../../../infrastructure/better-auth';
import { RATE_LIMITS, RateLimiterService, emailKey } from '../../../../infrastructure/rate-limiter.service';
import { callerHeaders, ipLimit } from '../../../session-issuer.service';
import { RequestPasswordResetCommand } from './request-password-reset.command';

/** Answers the same whether or not the account exists; the email (if any) goes via the outbox. */
@Injectable()
export class RequestPasswordResetHandler implements IUseCase<RequestPasswordResetCommand, void> {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly limiter: RateLimiterService,
  ) {}

  async execute({ email, caller }: RequestPasswordResetCommand): Promise<void> {
    await this.limiter.hit(`reset:ip:${caller.ip}`, ipLimit(this.config));
    await this.limiter.hit(`reset:email:${emailKey(email)}`, RATE_LIMITS.resetPerEmail);
    await this.auth.api.requestPasswordReset({ body: { email }, headers: callerHeaders(caller) });
  }
}
