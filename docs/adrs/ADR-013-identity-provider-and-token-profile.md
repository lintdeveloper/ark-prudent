# ADR-013: Authentication is Better Auth inside the API, with server-side sessions

**Status:** Accepted — chosen in S1/session-6; not built yet
**Date:** 2026-12-24 · **Session:** S1/session-1 (verifier), S1/session-6 (decision)
**Supersedes / amends:** replaces this ADR's earlier open question (which provider) and the S1/session-6
Auth0 draft. Amends ADR-023: route roles come from the membership, and `role_mismatch` is retired.
Paired with ADR-018 (portal sessions and screens).

Evidence labels: [V] verified from a primary source (docs, published package source, advisory) in
S1/session-6, [E] executed here, [R] recommendation, [A] assumption the build must confirm.

## Context

- The take-home needs working credentials for three user types, including two separate investors,
  on a live app (`docs/product/ark-assessment.md` §8). Prudent must also be able to **invite** people
  by email; invitees set their own password; forgotten passwords are reset by email.
- The owner requires **our own design system for every auth screen and email**. A vendor-hosted login
  page does not meet that.
- Identity data should stay in **our Postgres**, so that it can be hosted in Nigeria later if CBN
  residency rules apply.
- Deadline: Sunday 27 December 2026, 20:22 WAT.

## Options researched (S1/session-6)

| Option                                           | Extra server | Our own screens                                                                            | Where users are stored          | Verdict                                                                                                                          |
| ------------------------------------------------ | ------------ | ------------------------------------------------------------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Better Auth** (library in our API)             | No           | Yes                                                                                        | Our Postgres                    | **Chosen**                                                                                                                       |
| Auth0                                            | No           | Only on a paid plan with a custom domain (Advanced Customizations for Universal Login) [V] | Auth0's region, none in Nigeria | Rejected: design requirement and residency                                                                                       |
| Auth.js v5                                       | No           | Yes                                                                                        | Our DB                          | Rejected: now maintained by Better Auth [V]; the credentials provider leaves hashing, storage, rate limiting and reset to us [V] |
| Lucia                                            | No           | Yes                                                                                        | Our DB                          | Rejected: deprecated in 2025 [S]                                                                                                 |
| Ory Kratos, Keycloak, SuperTokens, Supabase Auth | **Yes**      | Yes (Keycloak only through its own themes)                                                 | Self-hosted                     | Rejected: one more service to run and secure                                                                                     |
| Stytch, WorkOS                                   | No           | Yes (headless)                                                                             | Their cloud, US                 | Rejected: residency                                                                                                              |
| Hand-written (Argon2id plus our own sessions)    | No           | Yes                                                                                        | Our DB                          | Rejected: every security control becomes our code, under a deadline                                                              |

Better Auth facts [V]: version **1.7.32** (published 2026-12-23), MIT licence, about 23 million npm
downloads a week, backed by Better Auth Inc., which joined Vercel in July 2026.

**Its security record is the main risk.** There are about 49 published advisories from December 2024 to
November 2026, in batches, and one fix regressed [V]. The critical ones are in plugins we will not use
(SSO, SCIM, OIDC provider, Expo). Two touch our design directly, and the configuration below avoids
both:

- GHSA-fvxx-76fc-893x: revoked sessions stayed valid with the cookie cache or secondary storage on.
  Fixed in 1.7.16.
- CVE-2026-53514: organization-plugin invitations could be accepted by an unverified account; the fix
  regressed between 1.6.14 and 1.7.16.

## Decision

### 1. Better Auth 1.7.32, pinned exactly, with the smallest surface

- Exact version `1.7.32` (never below 1.7.16). Upgrades are deliberate, one at a time, with the full
  test suite. Dependabot alerts on GitHub security advisories for `better-auth`.
- **Enabled:** email and password, and the `bearer` plugin. **Nothing else.** No organization, admin,
  SSO, magic-link, OIDC or passkey plugins. Telemetry off explicitly.

### 2. Mounted by us, not by the community NestJS module

- `toNodeHandler(auth)` handles `/v1/auth/*` only (`basePath: "/v1/auth"`), registered **before** the
  JSON body parser, so the rest of the API keeps its parser. The community module
  (`@thallesp/nestjs-better-auth`) is not used: it disables body parsing app-wide and installs a global
  guard that would compete with ours [V].
- Our `AuthenticationGuard` calls `auth.api.getSession({ headers })` and builds the `ActorContext`
  from the session's user. Everything after that (membership, record rules) is unchanged (ADR-023).

### 3. Opaque server-side sessions, not JWTs

- A session is a row in `auth_session`. The portal server sends its **signed** session token as
  `Authorization: Bearer …` (`bearer({ requireSignature: true })`).
- Each request looks the session up in the database. There is no cookie cache and no secondary
  storage, so **sign-out and revocation take effect on the next request** [V]. This follows OWASP's
  session management guidance for first-party applications.
- The JOSE verifier and the development token issuer are **retired**. Tests sign in through the real
  endpoint with seeded passwords, so the tested path is the production path.

### 4. Session lifetime (OWASP ranges)

| Rule             | Value      | How                                                                                                          |
| ---------------- | ---------- | ------------------------------------------------------------------------------------------------------------ |
| Idle timeout     | 30 minutes | `session.expiresIn: 1800`, extended on use (`updateAge: 300`)                                                |
| Absolute timeout | 8 hours    | Better Auth has no absolute cap [V]. Our guard refuses and revokes a session older than 8 h from `createdAt` |
| Cookie cache     | off        | Keeps revocation immediate (GHSA-fvxx)                                                                       |

### 5. Users and tenancy

- **Tables:** Better Auth's four tables in our database, renamed with `modelName` to `auth_user`,
  `auth_session`, `auth_account` and `auth_verification`, with UUID ids. They are created by **our own
  committed migration** (generated, reviewed, never by the CLI at runtime), so the drift gates cover
  them.
- **Tenant:** `auth_user.tenant_id` is a server-only field (`additionalFields`, `input: false`). A
  client that tries to set it gets a 400 [V].
- **Link to our model:** `users.external_id = auth_user.id`. Organization and role still come from the
  membership (ADR-023).
- **No public sign-up:** `disableSignUp: true` [V]. Accounts are created only by accepting an
  invitation, or by the seed in development and test.
- **Row-level security:** the `auth_*` tables are global, because the tenant is unknown until after
  sign-in. Only the API role can read them. Nothing else reads them, and no endpoint returns them.

### 6. Passwords

- **Argon2id** (19 MiB memory, t=2, p=1, OWASP's minimum) through Better Auth's custom `hash`/`verify`,
  replacing its default scrypt [V]. Library: a prebuilt Argon2 binding, so no install script needs
  approval [A].
- Length 12 to 128 characters. No composition rules.

### 7. Invitations are ours, not the organization plugin's

- `invitations` table: tenant, email, display name, organization, role (the same role-fits-kind rule as
  memberships), **SHA-256 of a 32-byte random token**, expiry (72 h), status
  (pending, accepted, revoked, expired), invited by, accepted at.
- Accepting an invitation:
  1. lock the invitation row;
  2. create the auth user and its password account, or reuse it if one already exists for that email
     (e.g. after a failed earlier attempt);
  3. in one transaction, create our `users` row and membership, and mark the invitation accepted;
  4. return the signed-in session.
- Step 2 uses Better Auth's internal adapter, because `signUpEmail` is blocked by `disableSignUp`
  [V]. It is wrapped in one module of ours, with integration tests pinning its behaviour.
- **Caveat:** step 2 is outside our transaction. If step 3 fails, an auth user exists without a
  membership. It can do nothing (`membership_required`), and a retry reuses it.
- Accepting proves the person controls the email, so `emailVerified` is set at acceptance.

### 8. Password reset

- Better Auth's `request-password-reset` and `reset-password`, with
  `revokeSessionsOnPasswordReset: true` (off by default) [V].
- Token expiry: 1 hour [V].
- The reset response is the same whether or not the account exists [V].
- The email is queued through the outbox, not sent inline, so response timing does not reveal
  anything [R].
- The link is built from **configured** portal origins, never from the request's `Host` header. Each
  user gets the link for their own organization kind's portal.

### 9. Rate limiting, in two layers

- Better Auth's limiter **on in every environment** (it defaults to production only [V]), stored in the
  database (`storage: "database"`).
- The client IP arrives from the portal servers. The API trusts the forwarded IP header **only** when
  the request also carries the calling portal's shared internal key. Anyone else is limited by their
  connection address.
- **Our own limit as well:** failed sign-ins per email address, with backoff and no lockout. Better
  Auth's limiter has been bypassed twice before (IPv6 rotation, repeated slashes) [V].

### 10. Errors

| Case                                                    | Response                                                |
| ------------------------------------------------------- | ------------------------------------------------------- |
| Wrong email or wrong password                           | `401 invalid_credentials`. Same body and similar timing |
| Too many attempts                                       | `429 too_many_requests`, with `Retry-After`             |
| No session, unknown session, expired or revoked session | `401 unauthenticated`                                   |
| Valid session, no membership                            | `403 membership_required`                               |
| Membership suspended or out of window                   | `403 membership_inactive`                               |
| Invitation expired, used or revoked                     | `410 invitation_unavailable`. One message for all three |

## Consequences

- **Data stays in our Postgres**; there is no outside account to create and no extra server.
- **We own more configuration.** The tests below are the guard that it stays right.
- **Per-request cost:** one session lookup per call, indexed. Acceptable at this scale, and it is what
  makes revocation immediate.
- **Exit path:** the auth tables are plain tables in our database. Moving to another provider means
  migrating rows, not rewriting the API's authorization.
- **Code removed:** the JOSE verifier and the development token issuer. `@ark-prudent/auth` keeps the
  `ActorContext` type.
- **ADR-023 amended:** the token roles cross-check (`role_mismatch`) is retired, because a session
  carries no roles. Route roles come from the membership.
- **Deliberately not built:** two-factor login (the `twoFactor` plugin exists [V]; recommended for
  Prudent staff before production), single sign-on, self-service sign-up, and machine (service)
  credentials.

## Verification

**Unit tests:**

- Argon2id parameters.
- Invitation tokens: hashing, expiry and single use.
- Role-fits-kind for invitations.
- The absolute-timeout rule.
- The trusted-IP rule: the forwarded IP is accepted only with the portal key.
- Reset links are built from configured origins.

**Integration tests (real Postgres roles):**

- Only a Prudent context can create invitations.
- Accepting an invitation creates one user and membership, even when two accepts race.
- A retry after a failure in step 3 reuses the auth user.
- A client cannot write `tenant_id` on the auth user.

**E2E tests (built API, real sign-in):**

- Sign in, then `/v1/me`; wrong password gives 401 with the same body for an unknown email.
- After sign-out, **the old token gets 401 on the next request**.
- A session idle past 30 minutes, or older than 8 hours (clock moved in the database), gets 401.
- The full invitation path: invite, read the email from Mailpit, accept, sign in, see the right data.
  Reusing, revoking and expiring the link each give 410.
- Password reset: the request answers 202 for both known and unknown emails. Confirming revokes the old
  sessions. The reset token works once only.
- Repeated failed sign-ins give 429.
- Public sign-up (`/v1/auth/sign-up/email`) is refused.
- The 50 existing e2e tests move from the development issuer to real sign-in, with **no drop in count**.
