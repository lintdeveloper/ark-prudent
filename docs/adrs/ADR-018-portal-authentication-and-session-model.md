# ADR-018: Portal authentication, invitations and the session model

**Status:** Accepted — API side in S1/session-6; portals in S1/session-22 (PR #64); pages on the API in S1/session-24 (§5, PR #68); not deployed
**Date:** 2026-12-24 · **Session:** S1/session-1, decision S1/session-6
**Supersedes / amends:** replaces the S1/session-6 Auth0 draft of this ADR. Paired with ADR-013, which
chooses Better Auth and fixes session lifetimes, passwords and rate limits.

## Context

There are three portals: admin (Prudent staff), investor and investee. Each is a separately deployed
Next.js application with its own server side. The API holds the data. Every sign-in, set-password and
reset screen and every email must use our own design system. People join **only by invitation** from a
Prudent administrator.

## Decision

### 1. The portal server holds the session; the browser never sees a token

```
Browser ──ark_<portal>_session cookie──► Portal server (Next.js) ──Bearer <signed session token>──► API
```

- `ark_<portal>_session` (`ark_admin_session`, `ark_investor_session`, `ark_investee_session`) is an
  encrypted, `HttpOnly`, `Secure`, `SameSite=Lax` cookie holding the signed session token, encrypted
  with a per-portal key. Each portal has its own NAME as well as its own host and key: browsers do not
  separate cookies by port, so on one development machine a shared name let a sign-in to one portal
  replace the session in the other two (S1/session-22 review).
- The portal's server components and route handlers add `Authorization: Bearer` to their API calls.
  Client-side code never calls the API with credentials.
- Form posts (`/sign-in`, `/sign-out`, `/invite`, `/reset`) check `Origin` against the portal's own
  origin as well as relying on `SameSite`.
- Portal server calls carry `x-portal-key` (one per portal, held server-side). When that key is valid,
  the API trusts the forwarded client IP for rate limiting (ADR-013 §9).

### 2. Admission: each portal admits only its own type

After sign-in, and on each page load, the portal calls `GET /v1/me`:

| Portal   | Admits                        | Otherwise                                    |
| -------- | ----------------------------- | -------------------------------------------- |
| admin    | `organization.type = prudent` | 403 page: "This portal is for Prudent staff" |
| investor | `investor`                    | 403 page: "This portal is for investors"     |
| investee | `investee`                    | 403 page: "This portal is for investees"     |

- The API stays the authority on data. Admission only decides which screens a person reaches.
- A 401 from the API clears the cookie and redirects to `/sign-in?returnTo=…`. `returnTo` must be a
  relative path, or it is ignored.
- A 403 `membership_inactive` shows the "access suspended" page.
- The pages that clear a session (`/auth/expired`, `/auth/suspended`, `/auth/wrong-portal`, which also
  revokes the session at the API) are GETs, so any site can link to them and the Origin check of the
  form posts cannot apply. Each re-checks the session as a page load does and acts only when its
  condition holds; a valid member arriving by someone else's link goes home, still signed in
  (S1/session-22 review; end-to-end tested in both modes).

### 3. Screens (our design system), each in all three portals

| Route              | Purpose                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `/sign-in`         | Email and password                                                                         |
| `/invite?token=…`  | Shows "Join Investor A as an investor" and sets a password. `Referrer-Policy: no-referrer` |
| `/forgot-password` | Request a reset link. Always shows "If an account exists, we sent a link"                  |
| `/reset?token=…`   | Set a new password. `Referrer-Policy: no-referrer`                                         |
| `/sign-out` (POST) | Revokes the session at the API, then clears the cookie                                     |

The admin portal also has **Team and invitations**: invite, list pending, resend and revoke.

### 4. Sample-book mode (`PORTAL_DATA=demo`), for development and test

Added in S1/session-22, so the screens could be tried before integration. Since session 24 it is the
second implementation of the same `PortalData` interface as §5, kept for local work and the screens'
own tests.

- **What it is.** The pages read an in-memory sample book instead of the API, and sign-in offers the
  sample people of the portal's own type **with no password**. The session cookie is sealed exactly
  as in §1 and holds `demo:<person>` in place of an API token.
- **Where it may run.** Development and test only, where it is the default; every other environment
  defaults to `api` and refuses `demo` at start-up (`portalEnv`), because anyone could sign in as
  anyone. The gate is the repository's allowlist, `isDeveloperEnvironment(APP_ENV)`: refusing only
  `production` would also have admitted staging (S1/session-22 review). A reviewer-facing deployment
  runs `api` with the seeded accounts.
- **The two modes never mix.** A demo session is refused by a portal in `api` mode, and an API session
  by one in `demo` mode; either way the result is `/auth/expired` (end-to-end test: "never accepts a
  demo session in api mode").
- **It refuses what the API refuses.** Roles, maker-checker by person, closed transactions and the
  error codes mirror the API (`portal-kit/src/auth/permissions.ts` cites the handler behind each row),
  so the screens behave the same when the data source changes.
- **One book for the three portals.** It is a JSON file (`PORTAL_DEMO_BOOK`), so an action in one
  portal shows in the others. Each action reads, changes and saves the file holding a lock file
  (created exclusively, broken after 10 s if a portal died holding it), so two portals acting at
  once both keep their change. Unit-tested with concurrent actions; the lock removed, they lose writes.
- **A repeat is a replay.** The same repayment sent twice (same reference, amount and date) is
  recorded once and answered as success, as the API answers it; the reference with a different amount
  or date is refused `reference_taken`.
- **A saved book carries its shape's version** (`BOOK_VERSION`). A file in another shape is replaced
  by a fresh seed rather than read as this one: when reports followed the API in session 24, a book
  saved before it made every report page fail with a 500 (found by the end-to-end suite, which reused
  the default book file).

### 5. API mode (`PORTAL_DATA=api`): the pages read and act through the API

Built in S1/session-24 and merged to develop (PR #68); not deployed. `portal-kit/src/data/api/` implements `PortalData` with the shared
api-client, as the signed-in person (their session token, the portal key, their address).

- **The API is the authority; the view models follow the contracts.** Where the sample book had a
  field the API does not keep, the field went, not the API's shape: stock on hand, the agreement
  reference on the transaction page, who recorded a repayment, an editable address (it is Prudent's
  change, with a reason). Reports gained the site and their visit dates, alerts the `cleared` status,
  recommendations a due date (required for an investee action, as the API requires).
- **Visibility is the API's.** Nothing filters on top of what a party may read (access grants and
  row-level security), so a portal cannot show more than the API would. A read the API refuses (403 or 404) is "not there", as in the sample book.
- **A refusal is the API's own code.** An action that the API refuses comes back with the error code
  from the catalogue, which the page explains; anything else (unreachable, a 500, a code this build
  does not know) goes to the error page rather than being dressed up as a refusal.
- **"Open" alerts are open or acknowledged,** one rule (`needsAttention`) for both data sources and
  every badge; cleared and resolved alerts are not counted.
- **End-to-end:** two portals in `api` mode drive a report from draft to the investor by posting the
  pages' own forms as a browser without JavaScript does — the administrator drafts and submits, is
  refused publishing their own report (`maker_checker_required`), an analyst is refused (`forbidden`),
  the verifier publishes, the shortfall alert is raised in the same step, and the investor's portal
  shows report and alert (a 404 for the draft before). A repayment posted twice is recorded once, and
  the same reference with another amount is refused `reference_taken`; each asserted on database rows.
- **Not built (deferred by design for the assessment):** in the portals — evidence upload and
  download, amending a published report, raising a manual alert, setting and confirming milestones,
  transaction amendments and closure, an investee's response to a recommendation, organisation and
  membership administration beyond invitations. The API has all of them; only the screens are missing.
- **Cost:** the activity feed reads each visible transaction's history (the API keeps it per
  transaction, oldest first) and merges it; fine for the assessment's book, a feed endpoint if the
  book grows.

## Resources (API)

As built in S1/session-6. Every response uses the envelope (ADR-024). Better Auth's own routes are
**not mounted** (ADR-013 §2); these are our controllers calling it server-side.

| Method and path                                | Who                  | Success                                           | Errors                                                                                                            |
| ---------------------------------------------- | -------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `POST /v1/auth/sign-in`                        | public, rate-limited | 200 `Signed in` · `{token, expiresAt, user}`      | 400 · 401 `invalid_credentials` · 429                                                                             |
| `POST /v1/auth/sign-out`                       | any valid session    | 200 `Signed out` · `null`                         | 401                                                                                                               |
| `POST /v1/auth/password-reset`                 | public, rate-limited | 200, the same body for any email                  | 400 · 429                                                                                                         |
| `POST /v1/auth/password-reset/confirm`         | public, rate-limited | 200 · every session of the account ended          | 400 weak password · 410 `reset_link_unavailable` · 429                                                            |
| `POST /v1/invitations`                         | `prudent_admin`      | 201 `Invitation sent` · Invitation                | 400 · 404 organization · 409 `already_member` / `invitation_pending` · 422 `role_mismatch_type` / `invalid_party` |
| `GET /v1/invitations?status=&perPage=&cursor=` | `prudent_admin`      | 200, paged                                        | 400                                                                                                               |
| `POST /v1/invitations/:id/resend`              | `prudent_admin`      | 200 · new link, old one dead                      | 404 · 409 `invitation_not_pending`                                                                                |
| `POST /v1/invitations/:id/revoke`              | `prudent_admin`      | 200                                               | 404 · 409 `invitation_not_pending`                                                                                |
| `POST /v1/invitations/lookup`                  | public, rate-limited | 200 · InvitationPreview                           | 410 `invitation_unavailable` · 429                                                                                |
| `POST /v1/invitations/accept`                  | public, rate-limited | 200 `Welcome. Your account is ready.` · a session | 400 weak password · 409 `already_member` · 410 · 429                                                              |
| `GET /v1/me`                                   | any member           | 200                                               | 401 · 403 `membership_required` / `membership_inactive`                                                           |

Privacy across tenants: `already_member` on create means "already in THIS workspace". A login that
exists in another tenant is not revealed to this tenant's administrators: the invitation is created
and sent, and the person holding the link (the owner of the email) is told at acceptance that the email
already has an account. Logins are unique per email across all tenants.

Changes from the decision draft: the routes are ours, not Better Auth's names; the token comes back in
the body (`data.token`), not a `set-auth-token` header; **lookup is a POST** so the link token never
sits in a URL that access logs or proxies keep; **accept answers 200**, not 201, because it returns a
session rather than creating a resource the caller addresses; listing is `prudent_admin` only.

## Workflows, with sample data

The seeded workspace has Prudent staff, Investor A, Investor B, Alpha Agro, Horizon Foods and Meridian.

### W1. Sign in (Investor A)

```http
GET https://investor.arkprudent.app/                       → 307 /sign-in?returnTo=%2F
POST https://investor.arkprudent.app/sign-in  (email, password; Origin checked)
  → POST /v1/auth/sign-in
    { "email": "investor.a@demo.arkprudent.app", "password": "••••••••••••" }
  ← 200 { "status": true, "message": "Signed in",
          "data": { "token": "Wm9…sig", "expiresAt": "2026-12-26T09:30:00.000Z",
                    "user": { "email": "investor.a@demo.arkprudent.app", "displayName": "Investor A User" } } }
  → GET /v1/me   Authorization: Bearer Wm9…sig
  ← 200 { "status": true, "message": "Profile retrieved",
          "data": { "organization": { "type": "investor", "name": "Investor A", … }, "role": "investor", … } }
← 303 /    Set-Cookie: __session=<encrypted>; HttpOnly; Secure; SameSite=Lax; Path=/
```

A wrong password, or an unknown email, gets the same response:

```json
401 { "status": false, "message": "Email or password is incorrect.", "code": "invalid_credentials",
      "requestId": "8c1e…" }
```

### W2. Wrong portal

Alpha Agro's user signs in at `investor.arkprudent.app`. The API accepts the password, but `/v1/me`
returns `type: investee`. The portal revokes that session and shows "This portal is for investors —
sign in at investee.arkprudent.app".

### W3. Invite, then accept

```http
POST /v1/invitations          (Prudent admin's session)
{ "email": "ngozi@investor-a.example", "displayName": "Ngozi Okafor",
  "organizationId": "1a6f71bb-…", "role": "investor" }
← 201 { "status": true, "message": "Invitation sent",
        "data": { "id": "0194…c7", "email": "ngozi@investor-a.example", "displayName": "Ngozi Okafor",
                  "organization": { "id": "1a6f71bb-…", "name": "Investor A", "type": "investor" },
                  "role": "investor", "status": "pending", "expiresAt": "2026-12-27T16:00:00.000Z",
                  "invitedBy": { "id": "…", "displayName": "Prudent Administrator" },
                  "acceptedAt": null, "revokedAt": null,
                  "createdAt": "2026-12-24T16:00:00.000Z", "updatedAt": "2026-12-24T16:00:00.000Z" } }
```

The response never contains the token. The worker sends the email through the outbox
("Prudent Administrator has invited you to Investor A on Ark Prudent") with a link to
`https://investor.arkprudent.app/invite?token=Xk3…`, then deletes the link from the stored event.

```http
POST /v1/invitations/lookup   { "token": "Xk3…" }
← 200 { "status": true, "message": "Invitation found",
        "data": { "email": "ngozi@investor-a.example", "displayName": "Ngozi Okafor",
                  "organization": { "name": "Investor A", "type": "investor" }, "role": "investor",
                  "expiresAt": "2026-12-27T16:00:00.000Z" } }

POST /v1/invitations/accept   { "token": "Xk3…", "password": "••••••••••••" }
← 200 { "status": true, "message": "Welcome. Your account is ready.",
        "data": { "token": "Qp2…sig", "expiresAt": "…",
                  "user": { "email": "ngozi@investor-a.example", "displayName": "Ngozi Okafor" } } }
```

Using the same link again, or an expired or revoked one, gives one answer:

```json
410 { "status": false, "message": "This invitation can no longer be used. Ask Prudent to send a new one.",
      "code": "invitation_unavailable", "requestId": "…" }
```

### W4. Forgotten password

```http
POST /v1/auth/password-reset   { "email": "investor.a@demo.arkprudent.app" }
← 200 { "status": true, "data": null,
        "message": "If an account exists for that email, we have sent a link to reset the password." }
                                  (the same body for an unknown email)
```

The worker emails `https://investor.arkprudent.app/reset?token=Rt9…`. The token works once and expires
after one hour.

```http
POST /v1/auth/password-reset/confirm   { "token": "Rt9…", "password": "••••••••••••" }
← 200 { "status": true, "message": "Password updated. Sign in with your new password.", "data": null }
```

This revokes all of the user's sessions, and they sign in again (W1).

### W5. Sign out

```http
POST https://investor.arkprudent.app/sign-out
  → POST /v1/auth/sign-out   Authorization: Bearer Wm9…sig   ← 200
← 303 /sign-in    Set-Cookie: __session=; Max-Age=0
GET /v1/me   Authorization: Bearer Wm9…sig                    ← 401 unauthenticated
```

### W6. Suspension

A Prudent admin suspends Investor A's membership.

- Their next page load: `/v1/me` returns 403 `membership_inactive`, and the portal shows the
  "access suspended" page.
- The admin can also revoke all of the user's sessions.

### W7. Session expiry

- **Idle for 30 minutes:** the API answers 401, and the portal redirects to `/sign-in?returnTo=…`.
- **8 hours after sign-in:** the same, even if the user stayed active.

## Demo accounts (development and sandbox)

| Portal   | Account                          | Organization and role       |
| -------- | -------------------------------- | --------------------------- |
| admin    | `admin@demo.arkprudent.app`      | Prudent, `prudent_admin`    |
| admin    | `analyst@demo.arkprudent.app`    | Prudent, `prudent_analyst`  |
| admin    | `verifier@demo.arkprudent.app`   | Prudent, `prudent_verifier` |
| investor | `investor.a@demo.arkprudent.app` | Investor A, `investor`      |
| investor | `investor.b@demo.arkprudent.app` | Investor B, `investor`      |
| investee | `alpha@demo.arkprudent.app`      | Alpha Agro, `investee`      |
| investee | `horizon@demo.arkprudent.app`    | Horizon Foods, `investee`   |
| investee | `meridian@demo.arkprudent.app`   | Meridian, `investee`        |

- The seed sets these passwords from environment variables. They are never committed.
- The sandbox passwords go to the reviewers on the submission form.
- `demo.arkprudent.app` is a placeholder until the domain is chosen (ADR-019).

## Email

- **Development:** emails go to **Mailpit** in Docker Compose (inbox at http://localhost:8025).
- **Tests:** the e2e suite starts a small in-process SMTP sink and reads the links from the emails
  the worker really sent, so it needs no Docker.
- **Production:** a transactional provider (Resend or Postmark) on a domain we own, with SPF, DKIM
  and DMARC set up. **This needs an account and a domain from the owner.**
- **Until that exists:** the demo accounts are seeded. The "copy invitation link" fallback in the admin
  portal is **not built**; it would need the API to return the link once, which it deliberately does not
  today.

## Consequences

- One session design for all three portals. A shared package, `packages/portal-auth`, provides the
  cookie, the admission check and the form handling.
- Revocation is immediate, because the API looks the session up on every call (ADR-013 §3).
- There is no development-only shortcut in the portals: they sign in the same way in development, in
  tests and in production.
- **Deliberately not built:** two-factor login, "remember me", per-device session lists, and
  self-service email change.

## Verification

**Unit tests (`packages/portal-auth`):**

- Cookie encryption round-trips. A tampered cookie gives a redirect, not an error.
- `returnTo` accepts relative paths only.
- The admission table, for each portal and organization type.
- The `Origin` check refuses a foreign origin.

**E2E tests (built API and portals):**

- W1 to W7 as written, including that the old token gets 401 after sign-out.
- Wrong-portal admission refuses for all three portals.
- The full invitation path reads its link from the email (done at the API level in S1/session-6).
- Reset revokes the old sessions.
- The browser never receives the API token: no response body or non-HttpOnly cookie contains it.
