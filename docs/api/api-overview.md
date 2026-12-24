# API overview (prudent-platform)

**Status:** S1/session-5. Built: health, identity, the dev token issuer, and the first business milestone, which covers organizations, memberships, transactions, investor access grants, principal repayments and exposure. **Not built:** monitoring reports, evidence uploads, risk alerts, recommendations and commodity prices.

## Resources

Every `/v1` business route resolves the caller as **token `sub` (our `externalId`) → user → active membership → organization** from the database (ADR-023). No route accepts an organization id to scope by. A record the caller may not see is a **404**, not a 403, so its existence does not leak.

| Method and path                          | Roles                                                                              | Purpose                                                                                                              | Responses                                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live`                       | public                                                                             | The process is up. Never touches dependencies                                                                        | 200 `HealthStatus`                                                                                                  |
| `GET /health/ready`                      | public                                                                             | The instance can serve traffic (PostgreSQL reachable within 2 s)                                                     | 200 or 503 `HealthStatus`                                                                                           |
| `GET /v1/identity/me`                    | any authenticated                                                                  | How the token was read (no database)                                                                                 | 200 `{kind, externalId, tenantId, roles}` · 401                                                                     |
| `GET /v1/me`                             | any authenticated                                                                  | The caller's user, organization and role, **from the database**                                                      | 200 `Me` · 403 `membership_required`, `membership_inactive`, `role_mismatch`                                        |
| `GET /v1/organizations`                  | any authenticated                                                                  | Prudent: every organization. Others: their own plus counterparties on visible transactions                           | 200 `Organization[]`                                                                                                |
| `GET /v1/organizations/:id`              | any authenticated                                                                  | One organization, same visibility                                                                                    | 200 `Organization` · 404                                                                                            |
| `GET /v1/organizations/:id/memberships`  | Prudent staff                                                                      | Who belongs to an organization                                                                                       | 200 `Membership[]` · 403 · 404                                                                                      |
| `POST /v1/transactions`                  | `prudent_admin`, `prudent_analyst`                                                 | Create a transaction **and** the financing investor's access grant, plus an audit entry, in one database transaction | 201 `Transaction` · 400 `validation_failed` · 409 `reference_taken` · 422 `invalid_party`                           |
| `GET /v1/transactions`                   | all five roles                                                                     | Prudent: the whole book. Investor: transactions it holds an active grant for. Investee: its own                      | 200 `Transaction[]`                                                                                                 |
| `GET /v1/transactions/:id`               | all five roles                                                                     | One transaction, same visibility                                                                                     | 200 `Transaction` · 404                                                                                             |
| `GET /v1/transactions/:id/access-grants` | all five roles                                                                     | Who has contractual access. An investor sees only its own grant                                                      | 200 `AccessGrant[]` · 404                                                                                           |
| `GET /v1/transactions/:id/repayments`    | all five roles                                                                     | The repayment ledger of a visible transaction                                                                        | 200 `Repayment[]` · 404                                                                                             |
| `POST /v1/transactions/:id/repayments`   | `prudent_admin`, `prudent_analyst`                                                 | Record a principal repayment                                                                                         | 201 recorded · 200 replay of the same reference · 409 `reference_taken` · 422 `repayment_exceeds_outstanding` · 404 |
| `GET /v1/portfolio/exposure`             | `investor`, `investee`                                                             | The caller's own exposure, per transaction and in total                                                              | 200 `PortfolioExposure`                                                                                             |
| `GET /v1/book/exposure`                  | Prudent staff                                                                      | The whole book, in total and per investor                                                                            | 200 `BookExposure`                                                                                                  |
| `POST /dev/auth/token`                   | public, **only when `DEV_AUTH_ENABLED=true` and `APP_ENV` is development or test** | Development token issuer                                                                                             | 200 `{accessToken, …}` · 400                                                                                        |
| `GET /docs`, `GET /docs/openapi.json`    | public, only when `OPENAPI_ENABLED=true`                                           | Swagger UI and the OpenAPI document                                                                                  | 200                                                                                                                 |

"Prudent staff" means `prudent_admin`, `prudent_analyst` and `prudent_verifier`. Verifiers can read everything but write nothing yet; their write path is report verification, which is not built.

## Money and dates

- Money is **integer kobo, sent as a decimal string** (`"8000000000"` is ₦80,000,000.00). JSON numbers lose precision above 2^53, so they are never used for money.
- `currency` is `NGN` only in this release.
- `expectedVolume` is a decimal string with up to three places (tonnes). Dates are `YYYY-MM-DD`; instants are ISO 8601 UTC.
- Outstanding principal is **always computed** as capital deployed minus the sum of repayments. It is never stored.

## Shapes

`Transaction`

```json
{
  "id": "4c41c7f0-…",
  "reference": "TX-ALPHA-SESAME",
  "status": "active",
  "investee": { "id": "…", "name": "Alpha Commodities" },
  "investor": { "id": "…", "name": "Investor A" },
  "commodity": "Sesame",
  "unit": "tonne",
  "currency": "NGN",
  "capitalDeployedKobo": "10000000000",
  "principalRepaidKobo": "2000000000",
  "outstandingPrincipalKobo": "8000000000",
  "expectedVolume": "100.000",
  "procurementPriceKobo": "100000000",
  "projectedSalePriceKobo": "125000000",
  "startDate": "2026-10-01",
  "maturityDate": "2027-03-31",
  "deviationThresholdBps": 1000
}
```

`POST /v1/transactions` request. The body is **strict**: an unknown field such as `organizationId` is a 400.

```json
{
  "reference": "TX-ALPHA-SESAME-2",
  "investeeOrganizationId": "…",
  "investorOrganizationId": "…",
  "commodity": "Sesame",
  "unit": "tonne",
  "currency": "NGN",
  "capitalDeployedKobo": "4000000000",
  "expectedVolume": "40.000",
  "procurementPriceKobo": "100000000",
  "projectedSalePriceKobo": "125000000",
  "startDate": "2026-12-01",
  "maturityDate": "2027-05-31",
  "deviationThresholdBps": 1000,
  "agreementReference": "IB-ALPHA-2026-002"
}
```

`POST /v1/transactions/:id/repayments` request and response:

```json
{ "amountKobo": "500000000", "receivedOn": "2026-12-20", "reference": "RCPT-ALPHA-002" }
```

```json
{
  "repayment": {
    "id": "…",
    "transactionId": "…",
    "amountKobo": "500000000",
    "receivedOn": "2026-12-20",
    "reference": "RCPT-ALPHA-002",
    "recordedAt": "2026-12-24T10:00:00.000Z"
  },
  "replayed": false,
  "outstandingPrincipalKobo": "7500000000"
}
```

Money inputs must be positive and fit a PostgreSQL `bigint` (at most 9223372036854775807 kobo); `"0"` or a larger value is a 400. Two concurrent creates with one transaction `reference` give one 201 and one 409.

Re-sending the same `reference` with the same amount and date returns the original with `replayed: true` and status 200; a different amount or date is a 409. Two concurrent repayments that together exceed the outstanding principal cannot both succeed: the transaction row is locked, and a database trigger refuses over-repayment from any writer.

`AccessGrant`: `{id, transactionId, investor {id, name}, agreementReference, status: active|ended, effectiveFrom, effectiveTo, endedAt, endReason}`. There is no route that ends a grant yet. In the database, only active Prudent staff of the workspace can end one (by status, never by shortening its window), and only once outstanding principal is zero. A grant takes effect when the transaction is created, not at its start date.

`Me`: `{user {id, displayName}, organization {id, kind, name, status}, role}`.

`PortfolioExposure`: `{organization {id, name}, totals, transactions [{id, reference, outstandingPrincipalKobo}]}`.

`BookExposure`: `{totals, byInvestor [{id, name, totals}]}`, where `totals` = `{currency, transactionCount, capitalDeployedKobo, principalRepaidKobo, outstandingPrincipalKobo}`.

## Workflows served (assessment §6)

| Step                                                               | Built?                                | Route                                     |
| ------------------------------------------------------------------ | ------------------------------------- | ----------------------------------------- |
| 1. Prudent creates a transaction for an investee                   | Yes                                   | `POST /v1/transactions`                   |
| 2. The investor gets access through the agreement                  | Yes, in the same database transaction | access grant created with the transaction |
| 3–7. Monitoring visit, evidence, report, verification, publication | No                                    | next sessions                             |
| 8. A repayment is recorded                                         | Yes                                   | `POST /v1/transactions/:id/repayments`    |
| 9. The investor dashboard shows the updated exposure               | API yes, screen no                    | `GET /v1/portfolio/exposure`              |
| 10. Prudent's book reflects it                                     | API yes, screen no                    | `GET /v1/book/exposure`                   |

## Sample data

`pnpm db:seed` (development and test only) loads the assessment's book into the dev tenant: Prudent Monitoring, Investor A, Investor B, Alpha Commodities, Horizon Trading and Meridian Minerals, one user each (Prudent has admin, analyst and verifier), and the three transactions. Outstanding: Alpha ₦80m, Horizon ₦50m, Meridian ₦50m; Investor A ₦130m, Investor B ₦50m; book ₦180m. Volumes, prices, dates and agreement references are **fictional assumptions**; the assessment gives only capital and repayments.

## Conventions (implemented)

**Correlation**

- Send `x-request-id`. It is honoured if it matches `[A-Za-z0-9._:-]{1,128}`; otherwise a UUID is minted.
- It is returned on every response, logged on every line, and included in problem details.

**Errors**

- Errors use RFC 9457 `application/problem+json`: `{type, title, status, code, detail?, instance, correlationId}`.
- Branch on **`code`**. Titles are for humans and may change.

Current codes:

| Code                            | Meaning                                                    |
| ------------------------------- | ---------------------------------------------------------- |
| `validation_failed`             | The request failed validation                              |
| `unauthenticated`               | Missing or invalid credential                              |
| `forbidden`                     | Authenticated, but not allowed                             |
| `not_found`                     | No such resource or route, or one the caller may not see   |
| `membership_required`           | The token's user has no membership in this tenant          |
| `membership_inactive`           | The membership, user or organization is not active now     |
| `role_mismatch`                 | The token's roles do not include the membership's role     |
| `invalid_party`                 | An organization id is not an active org of the right kind  |
| `reference_taken`               | The reference is already used (transaction or repayment)   |
| `repayment_exceeds_outstanding` | The repayment is larger than the outstanding principal     |
| `idempotency_key_reused`        | The key was used for a different request                   |
| `idempotency_in_progress`       | A request with this key is still running                   |
| `internal_error`                | Unexpected failure; the detail is never sent to the client |

**Authentication**

- `Authorization: Bearer <JWT>` from the tenant's identity provider.
- Checks: signature by JWKS, issuer, audience `prudent-platform`; asymmetric algorithms only.
- Claims: `tenant_id` (UUID), `actor_kind` (`user` | `service`), `roles` (`prudent_admin`, `prudent_analyst`, `prudent_verifier`, `investor`, `investee`).
- The tenant is taken **only** from the token.

**Authorization**

- Routes are default-deny. A protected route must declare its roles.
- Roles decide which routes a caller may use. Which records an investor or investee may see is decided by their organization's link to each transaction: an explicit predicate in every query, with record-level RLS underneath (ADR-023).

**Idempotency**

- The persistence layer is implemented: tenant + key scope, request hash, replay, conflict and lease.
- The `Idempotency-Key` HTTP header is not handled yet. The two writes that exist are idempotent by their business `reference` (ADR-009).

**Versioning:** URL major version (`/v1`).

## Contract types

Defined in `@ark-prudent/contracts` and shared by the API, worker, portals and tests:

| Type                        | What it is                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `HealthStatus`              | Health response body                                                                                                                       |
| `ProblemDetails`            | RFC 9457 error body                                                                                                                        |
| `EventEnvelope`             | Async event envelope: `id`, dotted `type`, `schemaVersion`, `tenantId`, `occurredAt`, `correlationId`, `causationId?`, `actor?`, `payload` |
| `canonicalJson`, `digestOf` | JCS-style canonical serialisation and `sha256:` digests, with a golden-vector test                                                         |

The OpenAPI document is generated from code (`@nestjs/swagger`). Whether to move to contract-first before partner-facing endpoints is decision **ADR-014**.
