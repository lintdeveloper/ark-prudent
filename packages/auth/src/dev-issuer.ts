import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';
import type { ActorKind, Role } from './actor';

/**
 * Issuer name for tokens minted by the development issuer. It is deliberately not a URL, so it
 * can never be mistaken for, or configured as, a real identity provider's issuer.
 */
export const DEV_TOKEN_ISSUER = 'urn:ark-prudent:dev-issuer';

export type DevTokenRequest = {
  tenantId: string;
  subject: string;
  actorKind: ActorKind;
  roles: readonly Role[];
  /** RFC 8693 `act.sub`: the agent acting on the subject's behalf. */
  actingAgent?: string;
  audience: string;
  expiresInSeconds: number;
};

export type DevTokenIssuer = {
  readonly issuer: typeof DEV_TOKEN_ISSUER;
  /** Public half only: what a verifier needs. */
  readonly jwks: { keys: JWK[] };
  issue(request: DevTokenRequest): Promise<string>;
};

/**
 * A development-only token issuer, so the authenticated paths can be exercised before an identity
 * provider is chosen (decision ADR-013).
 *
 * The key pair is generated in memory per process and never written anywhere. A restart therefore
 * invalidates every token it issued, and no two processes trust each other's tokens. That is the
 * point: there is no file or secret to leak, and nothing that outlives a development session.
 *
 * Tokens carry exactly the claims a real provider must supply (see `createAccessTokenVerifier`),
 * so code exercised with them is exercised against the production contract.
 */
export async function createDevTokenIssuer(): Promise<DevTokenIssuer> {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  const kid = `dev-${Date.now().toString(36)}`;
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: 'EdDSA', use: 'sig' };

  return {
    issuer: DEV_TOKEN_ISSUER,
    jwks: { keys: [jwk] },
    issue: (r) =>
      new SignJWT({
        tenant_id: r.tenantId,
        actor_kind: r.actorKind,
        roles: [...r.roles],
        ...(r.actingAgent ? { act: { sub: r.actingAgent } } : {}),
      })
        .setProtectedHeader({ alg: 'EdDSA', kid, typ: 'JWT' })
        .setIssuer(DEV_TOKEN_ISSUER)
        .setAudience(r.audience)
        .setSubject(r.subject)
        .setIssuedAt()
        .setExpirationTime(`${r.expiresInSeconds}s`)
        .sign(privateKey),
  };
}
