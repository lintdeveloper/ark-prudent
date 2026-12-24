declare const actorBrand: unique symbol;

/** `user`: a person signed in to a portal. `service`: a system integration (e.g. a scheduled job). */
export type ActorKind = 'user' | 'service';

/**
 * Who is making a request, resolved from a VERIFIED credential. Branded so it can only come from
 * `createAccessTokenVerifier` (or a test helper), never be assembled from request fields: a tenant
 * id read from a header or body is a claim, not an identity.
 */
export type ActorContext = {
  readonly kind: ActorKind;
  /** The identity provider's permanent id for this actor: the token's `sub` claim. */
  readonly externalId: string;
  /** Tenant the credential was issued for. Taken from the token, never from the request. */
  readonly tenantId: string;
  readonly roles: readonly Role[];
  readonly audience: PortalAudience | 'prudent-platform';
  readonly authenticatedAt?: Date;
  readonly [actorBrand]: true;
};

/** The three portals each have their own audience, so a token minted for one is refused by another. */
export const PORTAL_AUDIENCES = ['prudent-admin-portal', 'investor-portal', 'investee-portal'] as const;
export type PortalAudience = (typeof PORTAL_AUDIENCES)[number];

/**
 * Role vocabulary, from the assessment's three user types. Prudent staff are split so that the
 * person who prepares a monitoring report and the person who verifies and publishes it can be
 * required to differ (maker-checker). Which RECORDS an investor or investee may see is decided by
 * their organisation's relationship to each transaction, not by role.
 */
export const ROLES = [
  'prudent_admin',
  'prudent_analyst',
  'prudent_verifier',
  'investor',
  'investee',
] as const;
export type Role = (typeof ROLES)[number];

export function brandActor(fields: Omit<ActorContext, typeof actorBrand>): ActorContext {
  return Object.freeze({ ...fields }) as ActorContext;
}
