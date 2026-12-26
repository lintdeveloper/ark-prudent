import { Inject, Logger, Module, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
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
import { assertConnectionSecurity } from '@ark-prudent/database';
import { AUTH_POOL, AuthAccessPolicy } from './infrastructure/auth-access-policy';
import { BETTER_AUTH, createAuth } from './infrastructure/better-auth';
import { PasswordResetDispatcher } from './infrastructure/password-reset-dispatcher';
import { PasswordResetMailer } from './infrastructure/password-reset-mailer';
import { RateLimiterService } from './infrastructure/rate-limiter.service';

/**
 * Identity: who is calling. Better Auth, inside this API and on our database (ADR-013). It gets its
 * own small pg pool (Better Auth's Kysely adapter takes a Pool) on its OWN role, prudent_auth: the
 * only role that can touch the authentication tables (ADR-036). Nothing else in the API uses it.
 */
@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: AUTH_POOL,
      inject: [PLATFORM_CONFIG],
      useFactory: (c: PlatformConfig) =>
        new Pool({
          connectionString: c.AUTH_DATABASE_URL,
          max: 5,
          application_name: 'prudent-platform-auth',
        }),
    },
    {
      provide: BETTER_AUTH,
      inject: [PLATFORM_CONFIG, AUTH_POOL, PasswordResetMailer, AuthAccessPolicy],
      useFactory: createAuth,
    },
    AuthAccessPolicy,
    PasswordResetDispatcher,
    PasswordResetMailer,
    RateLimiterService,
    SessionIssuer,
    SignInHandler,
    SignOutHandler,
    RequestPasswordResetHandler,
    ConfirmPasswordResetHandler,
    { provide: APP_GUARD, useClass: AuthenticationGuard },
  ],
  exports: [SessionIssuer, RateLimiterService, BETTER_AUTH, AUTH_POOL],
})
export class IdentityModule implements OnModuleInit, OnApplicationShutdown {
  constructor(
    @Inject(AUTH_POOL) private readonly pool: Pool,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  /**
   * Deployed, refuse to start on a connection the server reports as plaintext (ADR-036, ADR-037). An
   * unreachable database is logged and left to readiness, which applies the same rule per probe.
   */
  async onModuleInit(): Promise<void> {
    const check = await assertConnectionSecurity(
      async (sql): Promise<unknown[]> => (await this.pool.query<Record<string, unknown>>(sql)).rows,
      this.config.APP_ENV,
      'AUTH_DATABASE_URL',
    );
    if (check.outcome === 'unverified')
      new Logger('IdentityModule').warn(
        { reason: check.reason },
        'AUTH_DATABASE_URL: TLS not verified at boot (database unreachable); readiness will verify it',
      );
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
