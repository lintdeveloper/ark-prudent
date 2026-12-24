# ADR-013: Identity provider and token profile

**Status:** Requires approval — verifier built in S1/session-1, plus an interim development-only token issuer; amended by ADR-023; decision written in S1/session-6
**Date:** 2026-12-24 · **Session:** S1/session-1, decision S1/session-6
**Supersedes / amends:** amended by ADR-023 (organization and role come from the membership). Paired
with ADR-018 (how the portals hold a session).

Evidence labels: [V] verified from a primary source, [E] executed here, [R] recommendation,
[A] assumption to confirm during the build.

## Context

- The take-home must be submitted with **credentials for three user types, including two separate
  investor accounts**, against a live app (`docs/product/ark-assessment.md` §8). The development token
  issuer (`POST /dev/auth/token`) is refused outside development and test, so it cannot provide them.
- The API already verifies JOSE access tokens: issuer, audience `prudent-platform`, asymmetric
  algorithms only, remote JWKS (`packages/auth/src/verify.ts`) [E]. Today it **requires** three custom
  claims: `tenant_id`, `actor_kind` and `roles`.
- Since ADR-023, a user's organization and role come from their **membership row**, not the token. The
  token's `roles` claim is now only cross-checked (`role_mismatch`). Keeping roles in the identity
  provider as well means two sources of truth for one fact, kept in sync by hand.
- Deadline: Sunday 27 December 2026, 20:22 WAT. The choice must be live in about a day.

## Decision

### 1. Provider: Auth0 (hosted), one tenant per environment [R]

- **Why Auth0:** standard OpenID Connect (authorization code flow with PKCE, JWKS, audience-scoped
  access tokens), which is what the existing verifier already consumes. The hosted login page,
  password policy, brute-force protection and password reset come with it. The free plan covers up to
  25,000 monthly active users with no card [V: auth0.com/pricing]; eight demo users is far inside that.
- **Environments:** one Auth0 tenant for `sandbox` (the submitted demo), and one per further
  environment later. Development and CI keep the in-process development issuer, so tests never need
  the network or Auth0 secrets.

### 2. The token identifies the person and the workspace, nothing else

| Claim                           | Value                                    | What the API checks                                                                                   |
| ------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `iss`                           | `https://<auth0-tenant>/`                | equals `AUTH_ISSUER`                                                                                  |
| `aud`                           | includes `prudent-platform`              | includes `AUTH_AUDIENCE`                                                                              |
| `sub`                           | Auth0 user id, e.g. `auth0\|676a1f0c9e…` | required; becomes `ActorContext.externalId`                                                           |
| `exp`, `iat`                    | standard                                 | required; 5 s clock tolerance                                                                         |
| `azp`                           | the portal's Auth0 client id             | logged; not used for authorization                                                                    |
| `https://prudent.ark/tenant_id` | the workspace UUID                       | required, a UUID. Namespaced, as Auth0 recommends for custom claims [V: Auth0 "Create custom claims"] |

- **Removed from the token profile: `roles` and `actor_kind`.**
  - **Roles:** the route guard reads the role from the user's **active membership** (ADR-023), resolved
    from the database once per request. Suspending a membership takes effect on the next request, with
    no token to revoke, and there is no role in the IdP to drift out of sync. `role_mismatch` is
    retired, because a token can no longer claim a role.
  - **Actor kind:** every token is a user token. Machine (client-credentials) tokens are refused until
    a service actor is designed; Auth0 marks them with `gty: "client-credentials"` [A].
- **Algorithm:** RS256, Auth0's default for APIs [A]. It is added to the allowed list; HMAC stays refused.
- **Lifetime:** access token 10 minutes [R]. It is a bearer credential, so it is short; the portal
  refreshes it on its server (ADR-018).
- **Where the tenant claim comes from:** an Auth0 post-login Action copies
  `user.app_metadata.tenant_id` into the access token. `app_metadata` can be written only through the
  Management API, never by the user [A].

### 3. Accounts are provisioned, never self-registered

- Sign-up is disabled on the Auth0 connection. Accounts are created by a command,
  `pnpm auth:provision --env sandbox` (operator tooling, not an HTTP endpoint).
- For each user in the sample data it:
  1. creates the Auth0 user (email, generated password, `email_verified: true`,
     `app_metadata.tenant_id`), or finds the existing one by email;
  2. writes the Auth0 `user_id` into `users.external_id`, and the email into a new `users.email` column
     (a new additive migration);
  3. writes the credentials to a file **outside the repository** (mode 0600), for the submission form.
- It is idempotent: re-running it changes nothing, unless `--rotate-passwords` is passed.
- It authenticates as an Auth0 machine-to-machine application holding only `create:users`,
  `read:users` and `update:users` [R]. That client secret lives only in the operator's environment.

### 4. Configuration

| Variable            | Example                                                          | Notes                                         |
| ------------------- | ---------------------------------------------------------------- | --------------------------------------------- |
| `AUTH_ISSUER`       | `https://ark-prudent-sandbox.eu.auth0.com/`                      | exists                                        |
| `AUTH_JWKS_URL`     | `https://ark-prudent-sandbox.eu.auth0.com/.well-known/jwks.json` | exists                                        |
| `AUTH_AUDIENCE`     | `prudent-platform`                                               | new; hard-coded today                         |
| `AUTH_TENANT_CLAIM` | `https://prudent.ark/tenant_id`                                  | new; the development issuer keeps `tenant_id` |

The boot-time rules stay: staging and production refuse to start without an issuer, and the
development issuer cannot be combined with a real one.

## Alternatives

| Option                                                                     | Why it was not chosen                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Clerk**                                                                  | Good developer experience, but its session token is refreshed every 60 seconds and lives in a browser cookie with about 1.2 KB of room for custom claims [V: Clerk "Session tokens"]. That model suits "the browser calls the API", not our server-held session (ADR-018). Its Organizations feature would duplicate our membership model |
| **Keycloak, self-hosted**                                                  | Full control, and could run in-country (see Consequences). But it is one more stateful service to host, patch and back up, which cannot be done well before the deadline                                                                                                                                                                  |
| **Supabase Auth**                                                          | Workable, but brings a second Postgres-centred platform alongside ours for one feature                                                                                                                                                                                                                                                    |
| **First-party passwords** (our own login, Argon2id hashes, our own issuer) | No vendor account needed, and the issuer already exists. But we would own password storage, reset, lockout and breach detection: the riskiest code to write in a hurry. **Kept as the fallback** if Auth0 cannot be set up in time                                                                                                        |
| **Keep roles in the token**                                                | Two sources of truth for one fact. A suspended membership would keep working until the token expired, and every role change would need an IdP update                                                                                                                                                                                      |

## Consequences

- Easier: the portals get a standard login with no password code of ours. The API keeps its verifier
  and its existing per-request membership lookup (ADR-023).
- **Code to change** (S1/session-6, after approval):
  - verifier: tenant claim name and audience configurable; `roles` and `actor_kind` no longer read;
    RS256 allowed;
  - route guard: roles from the membership instead of the token; `role_mismatch` removed;
  - development issuer: stops accepting `roles` (it mints `sub` and the tenant only);
  - `users.email` column, and the provisioning command.
- **Data residency (production, not the take-home):** Auth0's public cloud regions do not include
  Nigeria [A], so emails and names would be held abroad. If CBN residency rules apply to identity
  data, production needs an in-country provider (for example self-hosted Keycloak). The token profile
  above is provider-neutral, so that would be a configuration and provisioning change, not an API change.
- **Deliberately not built:** multi-factor authentication (recommended for Prudent staff before
  production), single sign-on for organizations, self-service sign-up and invitations, and machine
  (service) actors.
- **Interim, unchanged:** the development token issuer (`POST /dev/auth/token`, `DEV_AUTH_ENABLED`)
  remains for development and test only. It is refused next to a real provider and keeps its key in
  memory per process.

## Verification

- Verifier unit tests: an Auth0-shaped token (RS256, namespaced tenant claim, no `roles`) is accepted.
  A missing or malformed tenant claim, the wrong audience, the wrong issuer, HS256, an expired token and
  a client-credentials token are refused.
- e2e: route roles come from the membership. A user whose membership is suspended gets 403 on the next
  request while their token is still valid; a valid token for a user with no membership gets
  `membership_required`.
- Provisioning: run twice against the sandbox tenant; the second run creates nothing.
- Manual: log in to each portal as each of the eight sandbox users (recorded in the session notes).
