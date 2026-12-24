import { createLocalJWKSet, createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { type ActorContext, type PortalAudience, ROLES, brandActor } from './actor';

export type AccessTokenVerifierOptions = {
  issuer: string;
  audience: PortalAudience | 'prudent-platform';
  /** Remote JWKS (production) or an in-memory key set (tests). */
  keys: { jwksUrl: URL } | { jwks: Parameters<typeof createLocalJWKSet>[0] };
  /** Asymmetric algorithms only: a shared HMAC secret lets every verifier mint tokens. */
  algorithms?: readonly ('EdDSA' | 'ES256' | 'RS256' | 'PS256')[];
  clockToleranceSeconds?: number;
};

const ClaimsSchema = z.object({
  sub: z.string().min(1),
  tenant_id: z.uuid(),
  actor_kind: z.enum(['user', 'service', 'agent']),
  roles: z.array(z.enum(ROLES)).default([]),
  act: z.object({ sub: z.string().min(1) }).optional(),
  auth_time: z.number().int().optional(),
});

export class AuthenticationError extends Error {
  override readonly name = 'AuthenticationError';
  constructor(readonly reason: 'invalid_token' | 'expired' | 'invalid_claims') {
    super(`authentication failed: ${reason}`);
  }
}

export function createAccessTokenVerifier(options: AccessTokenVerifierOptions) {
  const getKey: JWTVerifyGetKey =
    'jwksUrl' in options.keys
      ? createRemoteJWKSet(options.keys.jwksUrl)
      : createLocalJWKSet(options.keys.jwks);
  const algorithms = [...(options.algorithms ?? ['EdDSA', 'ES256'])];

  return async function verify(token: string): Promise<ActorContext> {
    let payload: unknown;
    try {
      ({ payload } = await jwtVerify(token, getKey, {
        issuer: options.issuer,
        audience: options.audience,
        algorithms,
        clockTolerance: options.clockToleranceSeconds ?? 5,
        requiredClaims: ['exp', 'iat', 'sub'],
      }));
    } catch (e) {
      throw new AuthenticationError(e instanceof errors.JWTExpired ? 'expired' : 'invalid_token');
    }
    const claims = ClaimsSchema.safeParse(payload);
    if (!claims.success) throw new AuthenticationError('invalid_claims');
    const c = claims.data;
    return brandActor({
      kind: c.actor_kind,
      subject: c.sub,
      tenantId: c.tenant_id,
      roles: c.roles,
      audience: options.audience,
      ...(c.act ? { actingAgent: c.act.sub } : {}),
      ...(c.auth_time ? { authenticatedAt: new Date(c.auth_time * 1000) } : {}),
    });
  };
}
