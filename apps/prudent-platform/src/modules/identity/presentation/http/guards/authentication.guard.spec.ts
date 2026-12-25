import { APIError } from 'better-auth/api';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import type { PlatformConfig } from '../../../../../config/config';
import { ApiException } from '../../../../../infrastructure/api-exception';
import { AuthenticationGuard } from './authentication.guard';
import type { Auth } from '../../../infrastructure/better-auth';

const TOKEN = `${'t'.repeat(32)}.${'s'.repeat(43)}`;

function guardWith(getSession: () => Promise<unknown>) {
  const auth = { api: { getSession } } as unknown as Auth;
  const config = { SESSION_ABSOLUTE_HOURS: 8 } as PlatformConfig;
  return new AuthenticationGuard(new Reflector(), auth, config);
}

function ctx(): ExecutionContext {
  const req = { headers: { authorization: `Bearer ${TOKEN}` } };
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

const codeOf = (e: unknown) => (e instanceof ApiException ? e.code : e);

describe('AuthenticationGuard', () => {
  it('answers 401 when Better Auth reports the session gone mid-refresh (not a 500)', async () => {
    const guard = guardWith(() =>
      Promise.reject(new APIError('UNAUTHORIZED', { message: 'Failed to get session' })),
    );
    expect(codeOf(await guard.canActivate(ctx()).catch((e: unknown) => e))).toBe('unauthenticated');
  });

  it('lets any other failure through as a server fault', async () => {
    const guard = guardWith(() => Promise.reject(new Error('database down')));
    const error = await guard.canActivate(ctx()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiException);
  });

  it('answers 401 for an unknown session', async () => {
    const guard = guardWith(() => Promise.resolve(null));
    expect(codeOf(await guard.canActivate(ctx()).catch((e: unknown) => e))).toBe('unauthenticated');
  });
});
