import { randomUUID } from 'node:crypto';
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, verifyPassword } from '@ark-prudent/auth';
import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import type { Pool } from 'pg';
import type { PlatformConfig } from '../../../config/config';
import type { AuthAccessPolicy } from './auth-access-policy';
import type { PasswordResetMailer } from './password-reset-mailer';
import { RESET_LINK_TTL_SECONDS } from './password-reset-mailer';

/** Better Auth reads the end user's IP from this header, which our controllers set from clientIp(). */
export const CLIENT_IP_HEADER = 'x-prudent-client-ip';

/**
 * Better Auth, configured to the smallest surface (ADR-013). Its HTTP handler is NOT mounted: our own
 * controllers call `auth.api.*` server-side, so every response uses our envelope, our validation and
 * our rate limits, and no Better Auth route is reachable that we did not choose.
 *
 * Settings that differ from Better Auth's defaults, and why:
 * - sign-up disabled: accounts come only from accepting an invitation (or the dev/test seed);
 * - Argon2id instead of scrypt (OWASP Password Storage);
 * - 30 min idle sessions instead of 7 days sliding, with no cookie cache, so sign-out and revocation
 *   take effect on the next request (GHSA-fvxx-76fc-893x was a revocation bypass with the cache on);
 *   the 8 h absolute limit Better Auth does not have is enforced by our guard;
 * - a password reset revokes every session (off by default);
 * - reset tokens are stored hashed (plain by default);
 * - telemetry off; the only plugin is `bearer`, with signed tokens required;
 * - database hooks (S1/session-21): no session and no reset token for a login whose person,
 *   membership or organization is inactive, and a per-account cap on reset links; a completed
 *   reset retires every other outstanding link (AuthAccessPolicy).
 *
 * `pool` connects as prudent_auth, the only role with any privilege on the auth tables (ADR-036).
 */
export function createAuth(
  config: PlatformConfig,
  pool: Pool,
  mailer: PasswordResetMailer,
  policy: AuthAccessPolicy,
) {
  return betterAuth({
    appName: 'Ark Prudent',
    secret: config.AUTH_SECRET,
    baseURL: config.API_PUBLIC_URL,
    basePath: '/v1/auth',
    trustedOrigins: [config.PORTAL_URL_ADMIN, config.PORTAL_URL_INVESTOR, config.PORTAL_URL_INVESTEE],
    database: pool,
    telemetry: { enabled: false },
    rateLimit: { enabled: false },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword },
      resetPasswordTokenExpiresIn: RESET_LINK_TTL_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, token }) => mailer.queue(user, token),
      onPasswordReset: ({ user }) => policy.afterPasswordReset(user.id),
    },
    databaseHooks: {
      // `false` vetoes the insert: sign-in then fails as UNAUTHORIZED, which the session issuer
      // answers exactly like a wrong password; a vetoed reset token is no token and no email.
      session: {
        create: {
          before: async (session) => ((await policy.mayHoldSession(session.userId)) ? undefined : false),
        },
      },
      verification: {
        create: {
          before: async (verification) =>
            (await policy.mayIssueResetLink(verification.value)) ? undefined : false,
        },
      },
    },
    session: {
      modelName: 'auth_session',
      expiresIn: config.SESSION_IDLE_MINUTES * 60,
      updateAge: 5 * 60,
      cookieCache: { enabled: false },
      fields: {
        userId: 'user_id',
        expiresAt: 'expires_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    user: {
      modelName: 'auth_user',
      fields: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
      additionalFields: {
        // Server-only: a client that sends tenantId is refused, never trusted.
        tenantId: { type: 'string', required: true, input: false, fieldName: 'tenant_id' },
      },
    },
    account: {
      modelName: 'auth_account',
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    verification: {
      modelName: 'auth_verification',
      storeIdentifier: 'hashed',
      fields: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
    },
    advanced: {
      // A function, not "uuid": with "uuid" on Postgres Better Auth leaves the id to a column default.
      database: { generateId: () => randomUUID() },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      // The reset email is queued AFTER the response is decided, not while the caller waits: only a
      // real account has that work to do, so awaiting it would let response time reveal which emails
      // have accounts. Better Auth attaches its own catch-and-log to the promise it hands over.
      backgroundTasks: {
        handler: (task: Promise<unknown>) => {
          void task;
        },
      },
    },
    plugins: [bearer({ requireSignature: true })],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export const BETTER_AUTH = Symbol('BETTER_AUTH');
