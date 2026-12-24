declare const actorBrand: unique symbol;

export type ActorKind = 'user' | 'service' | 'agent';

/**
 * Who is making a request, resolved from a VERIFIED credential. Branded so it can only come from
 * `createAccessTokenVerifier` (or a test helper), never be assembled from request fields: a tenant
 * id read from a header or body is a claim, not an identity.
 */
export type ActorContext = {
  readonly kind: ActorKind;
  /** Stable subject identifier from the issuer (`sub`). */
  readonly subject: string;
  /** Tenant the credential was issued for. Taken from the token, never from the request. */
  readonly tenantId: string;
  readonly roles: readonly Role[];
  /** For an agent acting on a person's behalf (RFC 8693 `act`): the agent; `subject` is the principal. */
  readonly actingAgent?: string;
  readonly audience: PortalAudience | 'prudent-platform';
  readonly authenticatedAt?: Date;
  readonly [actorBrand]: true;
};

/** The three portals each have their own audience, so a token minted for one is refused by another. */
export const PORTAL_AUDIENCES = ['prudent-admin-portal', 'investor-portal', 'investee-portal'] as const;
export type PortalAudience = (typeof PORTAL_AUDIENCES)[number];

/**
 * Role vocabulary. Deliberately small: authority beyond "which surface may you use" is decided by
 * the policy module per action, not by stacking roles.
 */
export const ROLES = ['platform_admin', 'platform_operator', 'approver', 'investor', 'investee'] as const;
export type Role = (typeof ROLES)[number];

export function brandActor(fields: Omit<ActorContext, typeof actorBrand>): ActorContext {
  return Object.freeze({ ...fields }) as ActorContext;
}
