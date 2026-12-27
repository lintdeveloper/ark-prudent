# ADR-013: Authentication is Better Auth inside the API, with server-side sessions

**Status:** Accepted — built in S1/session-6; running in the assessment demo, not in production; amended by ADR-036
**Amended by ADR-036:**

- Better Auth connects as its own role, `prudent_auth`.
- Sessions and reset links are created only for active people.
- Lifecycle changes end sessions.
- Reset requests answer before any account work; reset limits are per caller, plus a silent cap per account.

The §4 sessions and §9 rate-limit text below no longer describe the reset limits; read ADR-036 for those.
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

### 2. Called by our own controllers; its HTTP handler is not mounted

- **Changed during the build.** Better Auth's HTTP handler (`toNodeHandler`) is **not mounted at all**.
  Our NestJS controllers (`/v1/auth/sign-in`, `/sign-out`, `/password-reset`, `/password-reset/confirm`)
  call `auth.api.signInEmail`, `signOut`, `requestPasswordReset` and `resetPassword` server-side [E].
  Every response therefore uses our envelope (ADR-024), our validation and our rate limits, and **no
  Better Auth route is reachable that we did not choose** (public sign-up, change-email, list-sessions
  and the rest simply do not exist on the network).
- The community module (`@thallesp/nestjs-better-auth`) is not used: it disables body parsing app-wide
  and installs a global guard that would compete with ours [V].
- Better Auth is ESM-only; it loads through Node 24's `require(esm)` in our CommonJS build [E].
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
- **No public sign-up:** `disableSignUp: true` [V], and the sign-up route is not mounted (§2).
  Accounts are created only by accepting an invitation, or by the seed in development and test.
- **Row-level security:** the `auth_*` tables are global, because the tenant is unknown until after
  sign-in. Only the API role can read them. Nothing else reads them, and no endpoint returns them.

### 6. Passwords

- **Argon2id** (19 MiB memory, t=2, p=1, OWASP's minimum) through Better Auth's custom `hash`/`verify`,
  replacing its default scrypt [V]. Library: a prebuilt Argon2 binding, so no install script needs
  approval [A].
- Length 12 to 128 characters. No composition rules.

### 7. Invitations are ours, not the organization plugin's

- `invitations` table: tenant, email, display name, organization, role (the same role-fits-type rule as
  memberships), **SHA-256 of a 32-byte random token**, expiry (72 h), status
  (pending, accepted, revoked, expired), invited by, accepted at.
- Accepting an invitation is **one database transaction** (changed during the build) [E]:
  1. `prudent_accept_invitation` locks the invitation row, checks it is pending, unexpired, for this
     email and for an active organization, then creates our `users` row and membership and marks it
     accepted (SECURITY DEFINER, so the invitee needs no organization context);
  2. in the same transaction, the login is written directly to `auth_user` and `auth_account` (the
     credential row with the Argon2id hash). Better Auth's tables are ordinary tables in our database, so
     there is no need for its internal adapter;
  3. after commit, the API signs the person in through `auth.api.signInEmail` and returns the session.
- Two racing accepts: the second waits on the row lock, then finds the invitation used and gets
  `410`. A failure anywhere rolls back everything, so there is never a login without a membership.
  The earlier draft's caveat (auth user created outside the transaction) no longer applies.
- Accepting proves the person controls the email, so `emailVerified` is set at acceptance.

### 8. Password reset

- Better Auth's `request-password-reset` and `reset-password`, with
  `revokeSessionsOnPasswordReset: true` (off by default) [V].
- Token expiry: 1 hour [V].
- The reset response is the same `200` whether or not the account exists [V][E].
- The email is queued through the outbox, not sent inline, so response timing does not reveal
  anything [R].
- The link is built from **configured** portal origins, never from the request's `Host` header. Each
  user gets the link for their own organization type's portal.

### 9. Rate limiting: ours, in the database

- **Changed during the build.** Better Auth's limiter only wraps its HTTP handler, which is not mounted
  (§2), so it is **disabled** and ours does the whole job [E]. It has been bypassed twice before (IPv6
  rotation, repeated slashes) [V], so this is no loss.
- A fixed-window counter in `rate_limit_buckets`: one `INSERT … ON CONFLICT DO UPDATE` increments or
  restarts the window atomically, so the limit holds across API instances and restarts.
- Limits: sign-in 30 per IP per minute (`AUTH_RATE_LIMIT_PER_IP`) **and** 10 **failed** attempts per
  account per 15 minutes; reset requests 3 per account per hour; invitation lookup and accept, and reset
  confirm, per IP. Keys hold a SHA-256 of the email, never the address. Over the limit:
  `429 too_many_requests`, `Retry-After`, `meta.retryAfterSeconds`.
- **Per account, only failures count, and a correct password clears them** (changed after review): a
  person who signs in often is never limited. Someone deliberately failing against an account can make
  its owner wait until 15 minutes after they stop. That is a backoff that ends by itself, never a lock
  someone must lift; it is the price of stopping a guesser who rotates addresses.
- An IPv6 address is counted as its **/64** (one subscriber is normally given a whole /64, so per-address
  counting would let them rotate); IPv4, including IPv4 mapped into IPv6, as the single address.
- The reset email is queued as a Better Auth background task, after the answer is decided, so response
  time does not reveal which emails have accounts.
- The client IP arrives from the portal servers. The API trusts `x-forwarded-for` **only** when the
  request also carries one of `PORTAL_KEYS` as `x-portal-key` (constant-time compare). Anyone else is
  limited by their connection address. `PORTAL_KEYS` is required in staging and production.

### 10. Errors

| Case                                                    | Response                                                |
| ------------------------------------------------------- | ------------------------------------------------------- |
| Wrong email or wrong password                           | `401 invalid_credentials`. Same body and similar timing |
| Too many attempts                                       | `429 too_many_requests`, with `Retry-After`             |
| No session, unknown session, expired or revoked session | `401 unauthenticated`                                   |
| Valid session, no membership                            | `403 membership_required`                               |
| Membership suspended or out of window                   | `403 membership_inactive`                               |
| Invitation expired, used or revoked                     | `410 invitation_unavailable`. One message for all three |
| Reset link expired or used                              | `410 reset_link_unavailable`                            |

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

## As built (S1/session-6)

| Area                     | Built                                                                                                                             | Open                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Sessions                 | Signed bearer tokens, DB lookup per request, 30 min idle, 8 h absolute (revoked when reached)                                     | Two-factor login for Prudent staff (recommended before production)                                                                             |
| Sign-in, sign-out, reset | Our controllers over `auth.api.*`; reset revokes every session; link single-use, 1 h                                              | —                                                                                                                                              |
| Invitations              | Aggregate + repository; one-transaction accept; resend revives with a new link; revoke                                            | Admin screens; **re-inviting a former member** (ended or suspended) is refused as `already_member`, so nobody can be brought back or moved yet |
| Emails                   | Outbox → worker → SMTP (nodemailer); the link is removed from the stored event after sending, and from an event that dead-letters | A sending domain and provider for production                                                                                                   |
| Rate limits              | DB fixed window, per IP (portal-trusted, IPv6 per /64) and per account (failures only)                                            | —                                                                                                                                              |
| Seed                     | Demo logins with a password from `SEED_PASSWORD`                                                                                  | —                                                                                                                                              |

Clock note [E]: invitation expiry is set by the API's clock and checked by the database's clock. They
must agree (NTP). Locally the Docker VM's clock was found 6 minutes behind the host; tests that age a
record therefore move the database's own clock.

## Verification

What was built and run in S1/session-6. ✓ = a test exists and passes; ○ = planned, not yet a test.

**Unit tests:**

- ✓ Argon2id parameters (`packages/auth/src/password.spec.ts`).
- ✓ Invitation aggregate: 72 h expiry, `expired` derived not stored, resend revives with a new link,
  no resend or revoke once accepted or revoked, role-fits-type (`invitation.spec.ts`).
- ✓ The absolute-timeout rule (`session-age.spec.ts`).
- ✓ The trusted-IP rule: `x-forwarded-for` believed only with a portal key; IPv6 counted per /64
  (`client-ip.spec.ts`).
- ✓ A session Better Auth reports gone mid-refresh is a 401, not a 500 (`authentication.guard.spec.ts`).
- ✓ Config refuses a missing or short `AUTH_SECRET`, http portal URLs and missing `PORTAL_KEYS` when
  deployed; the worker refuses to start deployed without `SMTP_URL`.
- ✓ Email templates escape names and refuse to send without a link.
- ○ Link building from configured origins has no unit test; the e2e asserts the host of both links.

**Integration tests (real Postgres roles, `tests/integration/src/invitations.int.spec.ts`):**

- ✓ Only a Prudent context can create invitations; an investor context cannot change one; tenants
  stay apart.
- ✓ CHECKs: role fits type, status carries its who and when, one pending invitation per email.
- ✓ Preview and accept: accepted once, creating one user and membership; refused when expired, for a
  different email, for an unknown token, or for a suspended organization.
- ✓ The worker role cannot read any `auth_*` table or `invitations`.

**E2E tests (built API and worker, real sign-in, `tests/e2e/src/auth.e2e.spec.ts`):**

- ✓ Sign in (email trimmed and case-folded), `/v1/me`, sign-out; **the old token gets 401 on the
  next request**.
- ✓ Wrong password and unknown email give the identical `401 invalid_credentials` body.
- ✓ An unsigned token, or one with a wrong signature, gets 401.
- ✓ A session past its idle expiry gets 401; a session older than 8 hours gets 401 **and its row is
  deleted**.
- ✓ The full invitation path: invite, the worker emails it (captured by an in-process SMTP sink), the
  link is removed from the stored event, lookup, accept, signed in as the right member, audit entries
  `invitation.created` then `invitation.accepted`.
- ✓ Two simultaneous accepts: one 200, one 410, and exactly one login, user and membership.
- ✓ Resend makes the old link 410; revoke makes the link 410; a second revoke is 409.
- ✓ Non-admins cannot invite; a role that does not fit is 422; an existing person is 409.
- ✓ Password reset: the same answer for known and unknown emails; the link goes to the person's own
  portal; confirming ends every session; the old password fails, the new works; the link works once.
- ✓ Rate limits: 429 with `Retry-After` per IP; a forged `x-forwarded-for` without a portal key is
  counted against the connection address; 10 wrong passwords for one account from 10 addresses, then
  429; correct sign-ins are never limited and clear earlier failures.
- ✓ The request log redacts `authorization` and `x-portal-key`.
- ✓ An email with a login in **another tenant** is invited like any new email (201); its owner is told
  at acceptance (409), and nothing is created.
- ✓ Six simultaneous invitations of one email: one 201, five 409, never a 500. (The race is real but
  timing-dependent: with the guard removed it showed a 500 in 2 of 3 runs.)
- ✓ An outbox event that dead-letters loses its link (`outbox.int.spec.ts`).
- ✓ A sign-in body carrying `tenantId` or `role` is refused field by field (`monitoring.e2e.spec.ts`).
- ✓ The existing e2e tests moved from the development issuer to real sign-in: **50 → 64**, no test
  removed without a replacement.
- ○ Accepting an expired link is proven at the database level (integration), not end to end.
