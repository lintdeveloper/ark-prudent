declare const actorBrand: unique symbol;

/**
 * Who is making a request, resolved from a VERIFIED server-side session (ADR-013). Branded so it can
 * only come from the authentication guard (or a test helper), never be assembled from request
 * fields: a tenant id read from a header or body is a claim, not an identity.
 *
 * It deliberately carries no roles: the organization and role come from the caller's membership in
 * the database, per request (ADR-023).
 */
export type ActorContext = {
  /** The authentication account's id (`auth_user.id`); our `users.external_id`. */
  readonly externalId: string;
  /** The workspace the account belongs to. Set server-side when the account is created. */
  readonly tenantId: string;
  /** The session this request was authenticated with, so it can be revoked (sign-out). */
  readonly sessionId: string;
  readonly authenticatedAt: Date;
  readonly [actorBrand]: true;
};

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
