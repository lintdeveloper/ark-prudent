import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthorizationGuard } from './authorization.guard';

/**
 * Authorization: may this actor use this ROUTE at all (default-deny, role-based). Whether a
 * specific ACTION with specific parameters is permitted is decided by the policy module.
 */
@Module({ providers: [{ provide: APP_GUARD, useClass: AuthorizationGuard }] })
export class AuthorizationModule {}
