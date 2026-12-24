# ADR-018: Portal authentication, invitations and the session model

**Status:** Accepted — chosen in S1/session-6 with ADR-013; not built yet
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
Browser ──__session cookie──► Portal server (Next.js) ──Bearer <signed session token>──► API
```

- `__session` is an encrypted, `HttpOnly`, `Secure`, `SameSite=Lax` cookie. It is scoped to that
  portal's host and holds the signed session token, encrypted with a per-portal key.
- The portal's server components and route handlers add `Authorization: Bearer` to their API calls.
  Client-side code never calls the API with credentials.
- Form posts (`/sign-in`, `/sign-out`, `/invite`, `/reset`) check `Origin` against the portal's own
  origin as well as relying on `SameSite`.
- Portal server calls carry `x-portal-key` (one per portal, held server-side). When that key is valid,
  the API trusts the forwarded client IP for rate limiting (ADR-013 §9).

### 2. Admission: each portal admits only its own kind

After sign-in, and on each page load, the portal calls `GET /v1/me`:

| Portal   | Admits                        | Otherwise                                    |
| -------- | ----------------------------- | -------------------------------------------- |
| admin    | `organization.kind = PRUDENT` | 403 page: "This portal is for Prudent staff" |
| investor | `INVESTOR`                    | 403 page: "This portal is for investors"     |
| investee | `INVESTEE`                    | 403 page: "This portal is for investees"     |

- The API stays the authority on data. Admission only decides which screens a person reaches.
- A 401 from the API clears the cookie and redirects to `/sign-in?returnTo=…`. `returnTo` must be a
  relative path, or it is ignored.
- A 403 `membership_inactive` shows the "access suspended" page.

### 3. Screens (our design system), each in all three portals

| Route              | Purpose                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `/sign-in`         | Email and password                                                                         |
| `/invite?token=…`  | Shows "Join Investor A as an investor" and sets a password. `Referrer-Policy: no-referrer` |
| `/forgot-password` | Request a reset link. Always shows "If an account exists, we sent a link"                  |
| `/reset?token=…`   | Set a new password. `Referrer-Policy: no-referrer`                                         |
| `/sign-out` (POST) | Revokes the session at the API, then clears the cookie                                     |

The admin portal also has **Team and invitations**: invite, list pending, resend and revoke.

## Resources (API)

Better Auth's routes, under `/v1/auth` (ADR-013):

| Method and path                        | Use                                                               |
| -------------------------------------- | ----------------------------------------------------------------- |
| `POST /v1/auth/sign-in/email`          | Sign in. Returns the session token in the `set-auth-token` header |
| `POST /v1/auth/sign-out`               | Revoke the current session                                        |
| `POST /v1/auth/request-password-reset` | Send a reset link. The same answer for any email                  |
| `POST /v1/auth/reset-password`         | Set a new password with the token. Revokes all sessions           |
| `POST /v1/auth/sign-up/email`          | **Disabled** (`disableSignUp`)                                    |

Ours:

| Method and path                     | Who                  | Responses                                                                                        |
| ----------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------ |
| `POST /v1/invitations`              | `prudent_admin`      | 201 · 400 invalid body · 409 `already_member` or `invitation_pending` · 422 `role_mismatch_kind` |
| `GET /v1/invitations?status=`       | Prudent staff        | 200, paged                                                                                       |
| `POST /v1/invitations/:id/resend`   | `prudent_admin`      | 200 (new token; old one dead) · 409 not pending                                                  |
| `POST /v1/invitations/:id/revoke`   | `prudent_admin`      | 200 · 409 not pending                                                                            |
| `GET /v1/invitations/lookup?token=` | public, rate-limited | 200 · 410 `invitation_unavailable`                                                               |
| `POST /v1/invitations/accept`       | public, rate-limited | 201 with a session · 400 weak password · 410                                                     |
| `GET /v1/me`                        | any signed-in user   | 200 (unchanged shape)                                                                            |

## Workflows, with sample data

The seeded workspace has Prudent staff, Investor A, Investor B, Alpha Agro, Horizon Foods and Meridian.

### W1. Sign in (Investor A)

```http
GET https://investor.arkprudent.app/                       → 307 /sign-in?returnTo=%2F
POST https://investor.arkprudent.app/sign-in  (email, password; Origin checked)
  → POST /v1/auth/sign-in/email
    { "email": "investor.a@demo.arkprudent.app", "password": "••••••••••••" }
  ← 200  set-auth-token: Wm9…sig
         { "user": { "id": "0194…a1", "email": "investor.a@demo.arkprudent.app", "name": "Investor A User" } }
  → GET /v1/me   Authorization: Bearer Wm9…sig
  ← 200 { "organization": { "kind": "INVESTOR", "name": "Investor A" }, "role": "investor", … }
← 303 /    Set-Cookie: __session=<encrypted>; HttpOnly; Secure; SameSite=Lax; Path=/
```

A wrong password, or an unknown email, gets the same response:

```json
401 { "type": "about:blank", "code": "invalid_credentials", "title": "Email or password is incorrect" }
```

### W2. Wrong portal

Alpha Agro's user signs in at `investor.arkprudent.app`. The API accepts the password, but `/v1/me`
returns `kind: INVESTEE`. The portal revokes that session and shows "This portal is for investors —
sign in at investee.arkprudent.app".

### W3. Invite, then accept

```http
POST /v1/invitations          (Prudent admin's session)
{ "email": "ngozi@investor-a.example", "displayName": "Ngozi Okafor",
  "organizationId": "1a6f71bb-…", "role": "investor" }
← 201 { "id": "0194…c7", "status": "pending", "expiresAt": "2026-12-27T16:00:00Z",
        "organization": { "kind": "INVESTOR", "name": "Investor A" }, "role": "investor" }
```

The response never contains the token. The worker sends the email through the outbox:
"Prudent Administrator invited you to join Investor A", with a link to
`https://investor.arkprudent.app/invite?token=Xk3…`.

```http
GET /v1/invitations/lookup?token=Xk3…
← 200 { "email": "ngozi@investor-a.example", "displayName": "Ngozi Okafor",
        "organization": { "name": "Investor A", "kind": "INVESTOR" }, "role": "investor",
        "expiresAt": "2026-12-27T16:00:00Z" }

POST /v1/invitations/accept   { "token": "Xk3…", "password": "••••••••••••" }
← 201  set-auth-token: Qp2…sig
       { "user": { "id": "…", "displayName": "Ngozi Okafor" },
         "organization": { "kind": "INVESTOR", "name": "Investor A" }, "role": "investor" }
```

Using the same link again, or an expired or revoked one, gives one answer:

```json
410 { "code": "invitation_unavailable", "title": "This invitation can no longer be used",
      "detail": "Ask Prudent to send a new invitation." }
```

### W4. Forgotten password

```http
POST /v1/auth/request-password-reset
{ "email": "investor.a@demo.arkprudent.app", "redirectTo": "/reset" }
← 200 { "status": true }          (the same body for an unknown email)
```

The worker emails `https://investor.arkprudent.app/reset?token=Rt9…`. The token works once and expires
after one hour.

```http
POST /v1/auth/reset-password   { "token": "Rt9…", "newPassword": "••••••••••••" }
← 200 { "status": true }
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

- **Development and test:** emails go to **Mailpit**, a local mail catcher in Docker Compose. E2E
  tests read the invitation and reset links from its API.
- **Production:** a transactional provider (Resend or Postmark) on a domain we own, with SPF, DKIM
  and DMARC set up. **This needs an account and a domain from the owner.**
- **Until that exists:** the admin portal shows "copy invitation link" once, right after inviting, and
  the demo accounts are seeded.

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
- The admission table, for each portal and organization kind.
- The `Origin` check refuses a foreign origin.

**E2E tests (built API and portals):**

- W1 to W7 as written, including that the old token gets 401 after sign-out.
- Wrong-portal admission refuses for all three portals.
- The full invitation path reads its link from Mailpit.
- Reset revokes the old sessions.
- The browser never receives the API token: no response body or non-HttpOnly cookie contains it.
