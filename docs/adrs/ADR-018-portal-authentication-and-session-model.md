# ADR-018: Portal authentication and session model

**Status:** Requires approval — nothing built; portals show no tenant data; decision written in S1/session-6
**Date:** 2026-12-24 · **Session:** S1/session-1, decision S1/session-6
**Supersedes / amends:** — (paired with ADR-013, which chooses the provider and the token)

Evidence labels: [V] verified from a primary source, [E] executed here, [R] recommendation,
[A] assumption to confirm during the build.

## Context

- There are three portals, each a separately deployed Next.js app (ADR-002): `prudent-admin-portal`,
  `investor-portal` and `investee-portal`. Today they call only the public health endpoint.
- The API accepts a bearer access token and decides everything else from the database (ADR-013,
  ADR-023).
- Investor and investee data is confidential between organizations. A token readable by browser
  JavaScript can be stolen by any script injection on the page; a cookie marked `HttpOnly` cannot be
  read by scripts at all.

## Decision

### 1. Each portal's server holds the session (backend for frontend) [R]

- Each portal is its own Auth0 **Regular Web Application**: a confidential client with its own client
  id and secret, using the authorization code flow with PKCE. Three applications, because there are
  three separately deployed apps with three callback URLs.
- The portal's server keeps the session in an **encrypted cookie**: `HttpOnly`, `Secure`,
  `SameSite=Lax`, scoped to that portal's own host. The cookie holds the Auth0 session, the refresh
  token and the current access token. **The browser never sees a token.**
- Every API call is made by the portal's **server** (server components, server actions, route
  handlers) with `Authorization: Bearer <access token>`. The browser talks only to its own portal.
- Library: Auth0's Next.js SDK (`@auth0/nextjs-auth0`, v4) [R]. Community reports describe trouble
  obtaining access tokens in some App Router contexts [V: community.auth0.com]. The build verifies
  the token path first; the fallback is a small OIDC client (`openid-client`) behind the same
  interface, with the same cookie and the same routes.

### 2. Session lifetime [R]

| Setting          | Value                                             | Why                                                          |
| ---------------- | ------------------------------------------------- | ------------------------------------------------------------ |
| Access token     | 10 minutes                                        | Bearer credential; short (ADR-013)                           |
| Refresh          | rotating refresh token, used by the portal server | The user is not sent back to the login page every 10 minutes |
| Idle timeout     | 30 minutes                                        | Financial data on shared machines                            |
| Absolute timeout | 12 hours                                          | One working day; then the user signs in again                |

Suspending a user takes effect on their **next API request**, because the API re-reads the membership
on every request (ADR-023). There is no need to wait for a session to expire.

### 3. Each portal admits only its own kind of organization

After login, the portal server calls `GET /v1/me` and admits the user only if the organization kind
matches the portal:

| Portal                 | Admits     | Anyone else sees                                                 |
| ---------------------- | ---------- | ---------------------------------------------------------------- |
| `prudent-admin-portal` | `PRUDENT`  | "This portal is for Prudent staff", with a sign-out button       |
| `investor-portal`      | `INVESTOR` | "This portal is for investors", with a sign-out button           |
| `investee-portal`      | `INVESTEE` | "This portal is for investee businesses", with a sign-out button |

This is a usability rule, not the security boundary. The API still enforces every record and route
rule whichever portal a request comes from.

### 4. Portal routes (resources)

| Route                  | Who                        | What it does                                                                                  |
| ---------------------- | -------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /auth/login`      | anyone                     | Starts login: redirects to Auth0 with PKCE, `state` and the API audience                      |
| `GET /auth/callback`   | Auth0 redirect             | Exchanges the code for tokens on the server; sets the session cookie; redirects to `returnTo` |
| `GET /auth/logout`     | signed in                  | Clears the cookie; redirects to Auth0 logout, then back to the portal's sign-in page          |
| `GET /` and every page | signed in **and** admitted | Rendered on the server from API data                                                          |
| any page, signed out   | —                          | Redirects to `/auth/login?returnTo=<page>`                                                    |

The route names are the SDK's defaults [A]; the build confirms them. No portal exposes a route that
returns a token to the browser.

### 5. Writes from the browser

Forms submit to **server actions** or route handlers on the portal's own origin. They are protected by
`SameSite=Lax` cookies plus an `Origin` check on every non-GET request, refused when the origin is not
the portal's own [R]. The portal server then calls the API with the user's token.

### 6. Development and tests do not need Auth0

- Each portal reads `AUTH_MODE`: `oidc` (Auth0) or `dev`. `dev` is refused at boot unless `APP_ENV` is
  `development` or `test`, the same rule as the API's development issuer.
- In `dev` mode, `/auth/login` shows the seeded users. Choosing one makes the portal server mint a
  token from the API's development issuer and store it in the **same session cookie, through the same
  code**. Everything after login (admission, data fetching, logout) runs the production path.

## Workflows, with sample requests and responses

Sample data: the sandbox workspace `01940000-0000-7000-8000-00000000de01`, seeded as in
`docs/api/api-overview.md`, and the eight accounts below. Auth0 user ids are illustrative; real ones
are assigned at provisioning.

| Person                | Email (sandbox)                  | Portal   | Organization (role)                     |
| --------------------- | -------------------------------- | -------- | --------------------------------------- |
| Prudent Administrator | `admin@demo.arkprudent.app`      | admin    | Prudent Monitoring (`prudent_admin`)    |
| Prudent Analyst       | `analyst@demo.arkprudent.app`    | admin    | Prudent Monitoring (`prudent_analyst`)  |
| Prudent Verifier      | `verifier@demo.arkprudent.app`   | admin    | Prudent Monitoring (`prudent_verifier`) |
| Investor A User       | `investor.a@demo.arkprudent.app` | investor | Investor A (`investor`)                 |
| Investor B User       | `investor.b@demo.arkprudent.app` | investor | Investor B (`investor`)                 |
| Alpha User            | `alpha@demo.arkprudent.app`      | investee | Alpha Commodities (`investee`)          |
| Horizon User          | `horizon@demo.arkprudent.app`    | investee | Horizon Trading (`investee`)            |
| Meridian User         | `meridian@demo.arkprudent.app`   | investee | Meridian Minerals (`investee`)          |

The domain is a placeholder: the address only needs to be unique, because no email is ever sent [A].
Passwords are generated at provisioning and never committed.

### W1. Sign in (Investor A, investor portal)

```http
GET https://investor.arkprudent.app/                    (no session cookie)
→ 307 Location: /auth/login?returnTo=%2F

GET https://investor.arkprudent.app/auth/login?returnTo=%2F
→ 302 Location: https://ark-prudent-sandbox.eu.auth0.com/authorize
      ?response_type=code
      &client_id=<investor-portal client id>
      &redirect_uri=https%3A%2F%2Finvestor.arkprudent.app%2Fauth%2Fcallback
      &scope=openid%20profile%20email%20offline_access
      &audience=prudent-platform
      &code_challenge=<S256 of verifier>&code_challenge_method=S256
      &state=<random>&nonce=<random>
  Set-Cookie: <transaction cookie holding the PKCE verifier, state and returnTo>; HttpOnly; Secure; SameSite=Lax

(Auth0's hosted page: investor.a@demo.arkprudent.app / ********)

GET https://investor.arkprudent.app/auth/callback?code=<code>&state=<random>
  portal server → POST https://ark-prudent-sandbox.eu.auth0.com/oauth/token
                  grant_type=authorization_code, code, code_verifier, client_id, client_secret, redirect_uri
               ← { "access_token": "eyJ…", "refresh_token": "v1.M…", "id_token": "eyJ…",
                   "token_type": "Bearer", "expires_in": 600 }
→ 302 Location: /
  Set-Cookie: __session=<encrypted session>; Path=/; HttpOnly; Secure; SameSite=Lax
```

Decoded access token (header `alg: RS256`):

```json
{
  "iss": "https://ark-prudent-sandbox.eu.auth0.com/",
  "sub": "auth0|676a1f0c9e2b4c0012ab34cd",
  "aud": ["prudent-platform", "https://ark-prudent-sandbox.eu.auth0.com/userinfo"],
  "iat": 1766592000,
  "exp": 1766592600,
  "azp": "<investor-portal client id>",
  "scope": "openid profile email offline_access",
  "https://prudent.ark/tenant_id": "01940000-0000-7000-8000-00000000de01"
}
```

There is no role and no organization in the token: both come from the membership.

### W2. Admission check, then the dashboard

```http
GET https://investor.arkprudent.app/                    Cookie: __session=…
  portal server → GET https://api.arkprudent.app/v1/me   Authorization: Bearer eyJ…
               ← 200 { "user": { "id": "dbc40a7a-…", "displayName": "Investor A User" },
                       "organization": { "id": "1a6f71bb-…", "kind": "INVESTOR", "name": "Investor A", "status": "active" },
                       "role": "investor" }
  kind is INVESTOR, so admitted
  portal server → GET https://api.arkprudent.app/v1/portfolio/exposure   Authorization: Bearer eyJ…
               ← 200 { "totals": { "outstandingPrincipalKobo": "13000000000", … }, … }
→ 200 text/html  (dashboard: outstanding ₦130,000,000 across 2 transactions)
```

### W3. Wrong portal (Alpha's user opens the investor portal)

```http
portal server → GET /v1/me ← 200 { …, "organization": { "kind": "INVESTEE", "name": "Alpha Commodities", … } }
→ 403 text/html  "This portal is for investors. You are signed in as Alpha User (Alpha Commodities)."  [Sign out]
```

### W4. Access token expires mid-session

```http
GET https://investor.arkprudent.app/transactions        (access token is 11 minutes old)
  portal server → POST /oauth/token  grant_type=refresh_token, refresh_token=v1.M…
               ← { "access_token": "eyJ…(new)", "refresh_token": "v1.N…(rotated)", "expires_in": 600 }
  Set-Cookie: __session=<re-encrypted>
  portal server → GET /v1/transactions  Authorization: Bearer eyJ…(new)  ← 200 […]
→ 200 text/html
```

If the refresh fails (idle or absolute timeout, or a revoked refresh token), the portal clears the
cookie and redirects to `/auth/login?returnTo=/transactions`.

### W5. Prudent suspends a user (takes effect at once)

```http
(Prudent sets Investor B User's membership to suspended)

GET https://investor.arkprudent.app/                    (Investor B's token is still valid for 7 minutes)
  portal server → GET /v1/me
               ← 403 { "code": "membership_inactive", "title": "Not allowed to act", … }
→ 403 text/html  "Your access to this workspace is suspended. Contact Prudent."  [Sign out]
```

### W6. Sign out

```http
GET https://investor.arkprudent.app/auth/logout
→ 302 Location: https://ark-prudent-sandbox.eu.auth0.com/v2/logout?client_id=…&returnTo=https%3A%2F%2Finvestor.arkprudent.app%2F
  Set-Cookie: __session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax
```

### W7. What the API refuses (unchanged API behaviour, now via real tokens)

| Request                                                       | Response                  |
| ------------------------------------------------------------- | ------------------------- |
| No `Authorization` header                                     | `401 unauthenticated`     |
| Expired token                                                 | `401 unauthenticated`     |
| A token from another Auth0 tenant (wrong `iss`)               | `401 unauthenticated`     |
| A token for another API (wrong `aud`)                         | `401 unauthenticated`     |
| A valid token whose user has no row in `users`                | `403 membership_required` |
| Investor B's valid token, `GET /v1/transactions/<Alpha's id>` | `404 not_found`           |

## Alternatives

| Option                                                                                                                       | Why it was not chosen                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tokens in the browser** (a single-page app storing the access token in memory or `localStorage`, calling the API directly) | Any injected script can read and send the token. It also needs CORS on the API and exposes the API's origin to every browser                                                                       |
| **One portal app with three sections**                                                                                       | Contradicts ADR-002 (separately deployed apps). It would also put investor and investee screens behind one cookie and one origin                                                                   |
| **Our own session store** (a server-side session table in Postgres, with the cookie holding only a session id)               | Allows instant session revocation, but is one more table and job to build. With the membership checked on every request (W5), the encrypted cookie is enough for now. Recorded as a production gap |
| **Clerk's browser-session model**                                                                                            | See ADR-013                                                                                                                                                                                        |

## Consequences

- No token reaches browser JavaScript, and no portal needs CORS on the API.
- Each portal needs three secrets: the Auth0 client secret, the cookie-encryption secret and the API
  base URL. They are set in the host's environment, never committed (ADR-019).
- **Build changes** (S1/session-6, after approval):
  - a shared `packages/portal-auth`: session helpers, the admission rule, the `AUTH_MODE` switch and the
    development login;
  - in each portal: middleware that requires a session, an admission check on `/v1/me`, the
    wrong-portal and suspended pages, and a header showing who is signed in, with sign-out;
  - API: the ADR-013 changes (roles from the membership, the new claim name).
- **Production gaps, recorded:**
  - a server-side session store for instant revocation;
  - MFA for Prudent staff;
  - Content Security Policy headers on the portals;
  - rate limiting on `/auth/*`.
- **Deliberately not built:** sign-up, invitations, password change inside the portal (Auth0's hosted
  reset page is used), and "remember me".

## Verification

Unit tests (no network):

- admission: each portal admits exactly its kind, and refuses the other two kinds, a suspended
  membership (`membership_inactive`) and an unknown user (`membership_required`);
- `AUTH_MODE=dev` refused at boot when `APP_ENV` is `sandbox` or `production`;
- the `Origin` check refuses a cross-origin POST and allows a same-origin one;
- session cookie attributes: `HttpOnly`, `Secure` (outside local http), `SameSite=Lax`, the portal's
  own path.

End-to-end tests (built portals and API as processes, `AUTH_MODE=dev`):

- signed out, `/` redirects to `/auth/login?returnTo=%2F`;
- signing in as Investor A shows ₦130,000,000; as Investor B, ₦50,000,000; Alpha's dashboard shows
  only Alpha's transaction;
- Alpha's user on the investor portal gets the wrong-portal page (403), and the response contains no
  investor data;
- suspending Investor B's membership in the database makes the next page load show the suspended page;
- after sign-out, `/` redirects to login again, and the old cookie value no longer works;
- no response body or `Set-Cookie` ever contains the raw access token: the test searches every
  response for the token string it minted.

Sandbox smoke check (manual, recorded in the session notes): each of the eight accounts signs in to its
portal through Auth0, sees the right figures, and is refused by the other two portals.
