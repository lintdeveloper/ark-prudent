import { type DynamicModule, Logger, Module, type Provider } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { createDevTokenIssuer } from '@ark-prudent/auth';
import { isDeveloperEnvironment } from '@ark-prudent/validation';
import type { PlatformConfig } from '../../config/config';
import { AuthenticationGuard } from './authentication.guard';
import { DevAuthController } from './dev-auth/dev-auth.controller';
import { DEV_TOKEN_ISSUER_PROVIDER } from './dev-auth/dev-auth.tokens';
import { IdentityController } from './identity.controller';

/**
 * Identity: who is calling. Consumes standard credentials (JWT access tokens from the tenant's
 * issuer); Prudent is not an identity provider. Delegation records arrive in milestone 1.
 *
 * The development token issuer is wired in only when DEV_AUTH_ENABLED=true AND APP_ENV is
 * development or test. Config already refuses any other combination; the second check here means
 * the route cannot be registered even if that validation were bypassed.
 */
@Module({})
export class IdentityModule {
  static forRoot(config: PlatformConfig): DynamicModule {
    const devAuth = config.DEV_AUTH_ENABLED && isDeveloperEnvironment(config.APP_ENV);
    const devProviders: Provider[] = devAuth
      ? [
          {
            provide: DEV_TOKEN_ISSUER_PROVIDER,
            useFactory: async () => {
              new Logger('DevAuth').warn(
                'DEV token issuer ENABLED: POST /dev/auth/token mints tokens this process trusts. Development only.',
              );
              return createDevTokenIssuer();
            },
          },
        ]
      : [];
    return {
      module: IdentityModule,
      controllers: [IdentityController, ...(devAuth ? [DevAuthController] : [])],
      providers: [...devProviders, { provide: APP_GUARD, useClass: AuthenticationGuard }],
    };
  }
}
