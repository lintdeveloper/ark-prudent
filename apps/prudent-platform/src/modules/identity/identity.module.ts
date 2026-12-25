import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Pool } from 'pg';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../config/config';
import { AuthController } from './presentation/http/controllers/auth.controller';
import { SessionIssuer } from './application/session-issuer.service';
import { SignInHandler } from './application/use-cases/commands/sign-in/sign-in.handler';
import { SignOutHandler } from './application/use-cases/commands/sign-out/sign-out.handler';
import { RequestPasswordResetHandler } from './application/use-cases/commands/request-password-reset/request-password-reset.handler';
import { ConfirmPasswordResetHandler } from './application/use-cases/commands/confirm-password-reset/confirm-password-reset.handler';
import { AuthenticationGuard } from './presentation/http/guards/authentication.guard';
import { BETTER_AUTH, createAuth } from './infrastructure/better-auth';
import { PasswordResetMailer } from './infrastructure/password-reset-mailer';
import { RateLimiterService } from './infrastructure/rate-limiter.service';

const AUTH_POOL = Symbol('AUTH_POOL');

/**
 * Identity: who is calling. Better Auth, inside this API and on our database (ADR-013). It gets its
 * own small pg pool (Better Auth's Kysely adapter takes a Pool), on the same least-privilege role.
 */
@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: AUTH_POOL,
      inject: [PLATFORM_CONFIG],
      useFactory: (c: PlatformConfig) =>
        new Pool({ connectionString: c.DATABASE_URL, max: 5, application_name: 'prudent-platform-auth' }),
    },
    {
      provide: BETTER_AUTH,
      inject: [PLATFORM_CONFIG, AUTH_POOL, PasswordResetMailer],
      useFactory: createAuth,
    },
    PasswordResetMailer,
    RateLimiterService,
    SessionIssuer,
    SignInHandler,
    SignOutHandler,
    RequestPasswordResetHandler,
    ConfirmPasswordResetHandler,
    { provide: APP_GUARD, useClass: AuthenticationGuard },
  ],
  exports: [SessionIssuer, RateLimiterService, BETTER_AUTH],
})
export class IdentityModule implements OnApplicationShutdown {
  constructor(@Inject(AUTH_POOL) private readonly pool: Pool) {}
  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
