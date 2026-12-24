import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthorizationGuard } from './authorization.guard';

/**
 * Authorization: may this actor use this ROUTE at all (default-deny, role-based). Which records an
 * investor or investee may read is a separate, data-level rule (their organisation's relationship
 * to each transaction), enforced where the records are queried.
 */
@Module({ providers: [{ provide: APP_GUARD, useClass: AuthorizationGuard }] })
export class AuthorizationModule {}
