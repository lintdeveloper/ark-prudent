import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthenticationGuard } from './authentication.guard';
import { IdentityController } from './identity.controller';

/**
 * Identity: who is calling. Consumes standard credentials (JWT access tokens from the tenant's
 * issuer); Prudent is not an identity provider. Delegation records arrive in milestone 1.
 */
@Module({
  controllers: [IdentityController],
  providers: [{ provide: APP_GUARD, useClass: AuthenticationGuard }],
})
export class IdentityModule {}
