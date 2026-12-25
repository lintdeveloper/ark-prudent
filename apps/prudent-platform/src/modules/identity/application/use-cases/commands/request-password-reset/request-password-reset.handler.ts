import { Inject, Injectable } from '@nestjs/common';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../../config/config';
import { PasswordResetDispatcher } from '../../../../infrastructure/password-reset-dispatcher';
import {
  RATE_LIMITS,
  RateLimiterService,
  emailKey,
  rateLimitSite,
} from '../../../../infrastructure/rate-limiter.service';
import { ipLimit } from '../../../session-issuer.service';
import { RequestPasswordResetCommand } from './request-password-reset.command';

/**
 * Answers the same, in the same way, whether or not the account exists or may reset (ADR-013 §9,
 * S1/session-21). The only awaited work is the caller's own counters, which are the same two rows
 * for any email; everything that depends on the account runs afterwards, in the dispatcher.
 *
 * Limits: per client IP (every public auth route), per IPv6 /48 site, and per email PER CALLER, so that a stranger
 * hitting one address uses up their own allowance and never the owner's. How many links an account
 * can receive in total is capped where the link is created (AuthAccessPolicy), silently.
 */
@Injectable()
export class RequestPasswordResetHandler implements IUseCase<RequestPasswordResetCommand, void> {
  constructor(
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
    private readonly limiter: RateLimiterService,
    private readonly dispatcher: PasswordResetDispatcher,
  ) {}

  async execute({ email, caller }: RequestPasswordResetCommand): Promise<void> {
    await this.limiter.hit(`reset:ip:${caller.ip}`, ipLimit(this.config));
    const site = rateLimitSite(caller.ip);
    if (site) await this.limiter.hit(`reset:site:${site}`, RATE_LIMITS.resetPerSite);
    await this.limiter.hit(
      `reset:email-caller:${emailKey(email)}:${caller.ip}`,
      RATE_LIMITS.resetPerEmailPerCaller,
    );
    this.dispatcher.submit(email, caller);
  }
}
