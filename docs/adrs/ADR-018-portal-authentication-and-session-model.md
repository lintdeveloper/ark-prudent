# ADR-018: Portal authentication, invitations and the session model

**Status:** Accepted — API S1/session-6; portals S1/session-22 (#64); on the API S1/session-24 (#68); sample book retired S1/session-25 (#77); reports complete S1/session-26 (#78); alerts and recommendations S1/session-27 (#79); milestones S1/session-28 (#80); transactions complete S1/session-29 (#81); organisations and team S1/session-30 (#82); market exposure and the audit trail S1/session-31 (#83); demo credentials S1/session-32 (#84); lists paged and the portals' acceptance proven S1/session-33; running in the assessment demo, not in production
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

The admin portal also has **Team and invitations** (`/team`, built in S1/session-30; this line
described it before it existed): Prudent's own people, and for an administrator the invite form
and every invitation by status, with resend and revoke. Each organisation's page invites to that
organisation, in the one role its type can hold.

### 4. Sample-book mode — retired in S1/session-25

**History only.** From S1/session-22 to session-24 the pages could also read an in-memory sample book
(`PORTAL_DATA=demo`), with sample people signing in with no password, so the screens could be tried
before the API was wired. Session 24 made it a second implementation of the same `PortalData`
interface as §5.

**Why it went.** Every screen still missing needed building twice, once over each source, and the
sample book had already drifted from the API once (session 24 found five fields it kept that the
API does not, and a book saved in an older shape broke every report page). The owner decided on
2026-12-26 that every screen is built against the API only. The pages, the end-to-end tests and the
deployment now run one path: the one a reviewer uses.

**What replaced it.** The seeded people (`pnpm db:seed`) sign in with a password like anyone else,
and `pnpm db:story` (`tools/sample-history`) gives them a monitoring history — reports in every
state, the shortfall alert acknowledged, a manual alert, recommendations open, done and withdrawn,
milestones met and overdue — written **through the API** as those people, never by SQL, so every
rule, read model and the audit hash chain hold. Each step reads what is there first and does only
what is missing: a second run writes nothing, and a run that stopped halfway finishes the history
rather than skipping it (end-to-end: `sample-history.e2e.spec.ts`).

### 5. The pages read and act through the API

Built in S1/session-24 and merged to develop (PR #68); not deployed. `portal-kit/src/data/api/` implements `PortalData` with the shared
api-client, as the signed-in person (their session token, the portal key, their address).

- **The API is the authority; the view models follow the contracts.** Where the sample book had a
  field the API does not keep, the field went, not the API's shape: stock on hand, the agreement
  reference on the transaction page, who recorded a repayment, an editable address (it is Prudent's
  change, with a reason). Reports gained the site and their visit dates, alerts the `cleared` status,
  recommendations a due date (required for an investee action, as the API requires).
- **Visibility is the API's.** Nothing filters on top of what a party may read (access grants and
  row-level security), so a portal cannot show more than the API would. A read the API refuses (403 or 404) is "not there": the page shows not-found.
- **A refusal is the API's own code.** An action that the API refuses comes back with the error code
  from the catalogue, which the page explains; anything else (unreachable, a 500, a code this build
  does not know) goes to the error page rather than being dressed up as a refusal.
- **Lists page on screen, 25 at a time (S1/session-33, ARK-27).** The data layer follows the API's
  cursor to the end, so a list is complete and a filter's count is true; the screen then shows it a
  page at a time with `?page=` (Previous, Next, "Showing 26–50 of 73"). A filter link carries no
  page, so it starts again at page 1; a page past the end shows the last page. Transactions,
  reports, alerts, recommendations, milestones (paged in reading order, then grouped) and activity
  page this way; the audit trail pages by the API's own sequence cursor. An empty list shows an
  empty state, not a blank panel. A transaction's Activity tab pages the same way (`?tab=activity&page=`)
  over every event; its other tabs (reports, repayments, milestones, recommendations) show the
  transaction's complete list unpaged, as do organisations, people and invitations: short lists.
- **The portals' acceptance (S1/session-33, ARK-27–29)** is driven end to end over the built apps:
  the empty states and paging above; Investor A sees exactly their two transactions and their totals
  (₦150m deployed, ₦20m repaid, ₦130m outstanding), and Investor B's transaction as not found with
  none of its data; the market price carries the freshness the API reports; an investee sees no
  other investee, no other investor and no book-wide screen, saves its contact details through
  the page (only email and phone are offered), and every other change to an organisation is refused
  by the API, each asserted on database rows. A stale price's label is a render test, because
  price series are global and append-only, so a test-made stale series could not be removed.
- **"Open" alerts are open or acknowledged,** one rule (`needsAttention`) for every count and badge;
  cleared and resolved alerts are not counted.
- **Today is the date in Lagos,** read per request (`lib/today.ts`): the dashboards' date and the date
  fields' defaults. Until session 25 it was the sample book's fixed 26 December 2026.
- **End-to-end:** two portals drive a report from draft to the investor by posting the
  pages' own forms as a browser without JavaScript does — the administrator drafts and submits, is
  refused publishing their own report (`maker_checker_required`), an analyst is refused (`forbidden`),
  the verifier publishes, the shortfall alert is raised in the same step, and the investor's portal
  shows report and alert (a 404 for the draft before). A repayment posted twice is recorded once, and
  the same reference with another amount is refused `reference_taken`; each asserted on database rows.
- **Reports complete (S1/session-26):** on a draft, an analyst or administrator edits its content
  (period, several visit dates, site, volume or "not measured", summary), adds and removes structured
  findings and attaches evidence; a published report is corrected by a new revision that carries its
  findings and needs a reason (ADR-026 §amendment). Each revision links to the other. Removing a
  finding posts the finding as the page showed it, so a list someone else changed meanwhile is
  refused (`stale_form`) rather than losing the wrong one, and every findings write names the
  `updatedAt` it read (ADR-026, S1/session-26), so two people editing at once get `report_changed`
  instead of one silently overwriting the other. Evidence is downloaded through the portal
  as the signed-in person (`/reports/{id}/evidence/{evidenceId}`): the API decides who may see it,
  and the file is served as an attachment under `Content-Security-Policy: sandbox`, never inline on
  the portal's origin. Uploads go through a server action whose two Next body caps (the action's and
  the request proxy's) are raised to 25 MB, above the API's 10 MB limit, so an oversized file reaches
  the form's own check and is refused in words; the API still sniffs the bytes.
- **Alerts and recommendations complete (S1/session-27):** an analyst or administrator raises a
  manual alert from what a visit showed (`/alerts/new`, linked from the transaction), and answers an
  alert with a recommendation linked to it (`alertId`); the alert's page lists what answers it. An
  administrator runs the alert rules on demand ("Run the rules now", `prudent_admin` only, as the API
  requires). A recommendation is withdrawn with a reason, and every portal has a Recommendations list
  (open, overdue, done, withdrawn) showing the investee's response and how each closed. The investee
  sees the alerts on its own transactions (ADR-027 §6) and responds to each recommendation once;
  the form is offered only while it is open and unanswered, and a replay is refused
  `recommendation_already_answered`. The investor's alert page and the investee's are read-only.
- **Milestones complete (S1/session-28):** an analyst or administrator sets a milestone
  (`/milestones/new`, linked from the transaction's Milestones tab) of each kind with only its own
  target, revises an open one (only the changed fields are sent, with the reason), confirms an
  activity by citing a published report on its transaction, and cancels with a reason. Every portal
  lists milestones and opens each one with its progress, the report or repayment it rests on, and
  how it was confirmed or cancelled; the investor and investee read only. The API's field refusals
  (a due date outside the term, a target above the capital, a report that cannot be cited) are
  shown as what to fix. A milestone met by its verified data offers Revise but not Cancel, and the
  API refuses its cancel `milestone_met` (ADR-030, S1/session-28).
- **Transactions complete (S1/session-29):** an analyst or administrator opens a transaction
  (`/transactions/new`: the investee and investor from the active organisations, the financing
  agreement that grants the investor access, and the terms; money typed in naira, the shortfall
  threshold in percent) and changes its terms (`/transactions/:id/amend`) as a correction with a
  reason or an amendment with the agreement's reference and effective date; only the changed terms
  are sent (ADR-031). A History tab, in every portal, lists each change old and new and who has
  access under which agreement, and how that access ended (ADR-033). An administrator reverses a
  repayment once, with its own reference and a reason (ADR-034), and closes the transaction once
  nothing is outstanding (the card says what is left instead of offering the form); every portal
  shows a closed transaction's date, closer and reason. The API's field refusals on a change of
  terms (a maturity before a repayment, a report period or a milestone; a start after a milestone; a
  capital below what is repaid) are mapped to what to look for, since only a code reaches the page.
- **Organisations and team (S1/session-30):** an analyst or administrator records an investor or
  investee (`/organizations/new`: legal and trading name, CAC registration type and number, tax ID,
  contact, and an investee's commodities; a similar name is refused until "a different company" is
  ticked), edits its profile with a reason (`/organizations/:id/edit`; only the changed fields are
  sent, an emptied field is cleared) and records the register check with its reference. An
  administrator suspends, reactivates or archives it with a reason (Prudent's own organisation
  always stays active), invites its people, and on each member changes the role (Prudent's
  organisation only, since investors and investees hold one role) or suspends, reactivates or ends
  the membership with a reason — never their own, which the page does not offer and the API
  refuses. A suspended member's next request is refused and their sessions end (ADR-032). `/team`
  is Prudent's people and every invitation, filtered by status, with resend (a new link) and
  revoke. The analyst sees the people and the profile but no administrator controls; the API's
  guards are the arbiter.
- **Market exposure and the audit trail (S1/session-31):** a Market page in the admin and investor
  portals shows the exposure at today's prices over the active transactions the viewer can see
  (`GET /v1/market/exposure` decides which: the whole book for Prudent, its own for an investor) —
  market value, outstanding, cover and the price-fall sensitivity, in total and per commodity — and
  lists each transaction not valued with the API's reason. Below it every price series with its
  source, cadence, origin (simulated is labelled), freshness and fetch failures; `/market/:code`
  shows a series' observations, newest first, with its licence. The investee portal has no Market
  page: the issue scoped it to Prudent and investors. An administrator's Audit trail page
  (`/audit`) lists the tenant's hash-chained entries oldest first, a page at a time by sequence
  number, filterable by type, each with every recorded field and its hash, and verifies the chain
  (`GET /v1/audit/verify`: intact over how many entries, or the first broken link and why) on the
  first unfiltered page and when asked ("Verify the chain"), not on every page, since each
  verification re-hashes the whole trail. An analyst sees the page explain that only an administrator reads it, instead of the
  API's refusal.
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

| Portal   | Account                          | Organization and role         |
| -------- | -------------------------------- | ----------------------------- |
| admin    | `admin@demo.arkprudent.app`      | Prudent, `prudent_admin`      |
| admin    | `analyst@demo.arkprudent.app`    | Prudent, `prudent_analyst`    |
| admin    | `verifier@demo.arkprudent.app`   | Prudent, `prudent_verifier`   |
| investor | `investor.a@demo.arkprudent.app` | Investor A, `investor`        |
| investor | `investor.b@demo.arkprudent.app` | Investor B, `investor`        |
| investee | `alpha@demo.arkprudent.app`      | Alpha Commodities, `investee` |
| investee | `horizon@demo.arkprudent.app`    | Horizon Trading, `investee`   |
| investee | `meridian@demo.arkprudent.app`   | Meridian Minerals, `investee` |

- `pnpm db:seed` gives every account the one password in `SEED_PASSWORD`, which is never committed;
  `pnpm db:story` then writes their monitoring history through the API (§4).
- A deployed tenant is seeded with `pnpm db:seed -- --deployed-demo`, which refuses
  `SEED_PASSWORD`; its accounts each get their own password from `pnpm demo:credentials`
  (S1/session-32, ARK-32): 27 characters, written once to a git-ignored 0600 file, sessions ended.
  `pnpm demo:check` proves each signs in only on its own portal and that the investors' books
  are disjoint. The file goes to the reviewers on the submission form and nowhere else.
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

- One session design for all three portals. A shared package, `packages/portal-auth` (built as `packages/portal-kit/src/auth/`), provides the
  cookie, the admission check and the form handling.
- Revocation is immediate, because the API looks the session up on every call (ADR-013 §3).
- There is no development-only shortcut in the portals: they sign in the same way in development, in
  tests and in production.
- **Deliberately not built:** two-factor login, "remember me", per-device session lists, and
  self-service email change.

## Verification

**Unit tests (`packages/portal-kit/src/auth/`):**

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
