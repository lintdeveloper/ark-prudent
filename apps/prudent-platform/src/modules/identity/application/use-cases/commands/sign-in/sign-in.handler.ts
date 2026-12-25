import { Inject, Injectable } from '@nestjs/common';
import type { Session } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import { ApiException } from '../../../../../../infrastructure/api-exception';
import { RATE_LIMITS, RateLimiterService, emailKey } from '../../../../infrastructure/rate-limiter.service';
import { SessionIssuer, ipLimit } from '../../../session-issuer.service';
import { SignInCommand } from './sign-in.command';

/**
 * Email and password. Rate-limited per client IP AND per account (by a hash of the email), so
 * neither one address nor many addresses can guess a password quickly. Limits back off; they never
 * lock an account, and a successful sign-in clears the account's failure count.
 */
@Injectable()
export class SignInHandler implements IUseCase<SignInCommand, Session> {
  constructor(
    private readonly sessions: SessionIssuer,
    private readonly limiter: RateLimiterService,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  async execute({ email, password, caller }: SignInCommand): Promise<Session> {
    await this.limiter.hit(`signin:ip:${caller.ip}`, ipLimit(this.config));
    const failures = `signin:failures:${emailKey(email)}`;
    await this.limiter.check(failures, RATE_LIMITS.signInFailuresPerEmail);
    try {
      const session = await this.sessions.openSession(email, password, caller);
      await this.limiter.clear(failures);
      return session;
    } catch (e) {
      if (e instanceof ApiException && e.code === 'invalid_credentials')
        await this.limiter.record(failures, RATE_LIMITS.signInFailuresPerEmail.windowSeconds);
      throw e;
    }
  }
}
