# API overview (prudent-platform)

**Status:** foundation milestone. Only the endpoints below exist. No governance endpoints (decisions, delegations, approvals, executions, evidence export) are implemented yet.

| Method and path                       | Auth                                                                                                       | Purpose                                                                               | Responses                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /health/live`                    | public                                                                                                     | The process is up. Never touches dependencies                                         | 200 `HealthStatus`                                                                  |
| `GET /health/ready`                   | public                                                                                                     | The instance can serve traffic (PostgreSQL reachable within 2 s)                      | 200 or 503 `HealthStatus`, with `checks.database`                                   |
| `GET /v1/identity/me`                 | bearer, any authenticated actor                                                                            | How Prudent resolved the caller's token                                               | 200 `{kind, subject, tenantId, roles, actingAgent}` · 401                           |
| `POST /dev/auth/token`                | public, **only when `DEV_AUTH_ENABLED=true` and `APP_ENV` is development or test**; absent (404) otherwise | Development token issuer: mints a bearer token this process trusts, until it restarts | 200 `{accessToken, tokenType, expiresIn, issuer, claims}` · 400 `validation_failed` |
| `GET /docs`, `GET /docs/openapi.json` | public, **only when `OPENAPI_ENABLED=true`** (refused in production)                                       | Swagger UI and the OpenAPI document                                                   | 200                                                                                 |

## Conventions (implemented)

**Correlation**

- Send `x-request-id`. It is honoured if it matches `[A-Za-z0-9._:-]{1,128}`; otherwise a UUID is minted.
- It is returned on every response, logged on every line, and included in problem details.

**Errors**

- Errors use RFC 9457 `application/problem+json`: `{type, title, status, code, detail?, instance, correlationId}`.
- Branch on **`code`**. Titles are for humans and may change.

Current codes:

| Code                      | Meaning                                                    |
| ------------------------- | ---------------------------------------------------------- |
| `validation_failed`       | The request failed validation                              |
| `unauthenticated`         | Missing or invalid credential                              |
| `forbidden`               | Authenticated, but not allowed                             |
| `not_found`               | No such resource or route                                  |
| `idempotency_key_reused`  | The key was used for a different request                   |
| `idempotency_in_progress` | A request with this key is still running                   |
| `internal_error`          | Unexpected failure; the detail is never sent to the client |

**Authentication**

- `Authorization: Bearer <JWT>` from the tenant's identity provider.
- Checks: signature by JWKS, issuer, audience `prudent-platform`; asymmetric algorithms only.
- Claims: `tenant_id` (UUID), `actor_kind` (`user` | `service` | `agent`), `roles`, and optionally `act.sub` for delegated agents.
- The tenant is taken **only** from the token.

**Authorization**

- Routes are default-deny. A protected route must declare its roles.
- Per-action authority (amounts, counterparties, approvals) belongs to the policy module, not to roles.

**Idempotency**

- The persistence layer is implemented: tenant + key scope, request hash, replay, conflict and lease.
- The `Idempotency-Key` HTTP header handling arrives with the first mutating endpoint.

**Versioning:** URL major version (`/v1`).

## Contract types

Defined in `@ark-prudent/contracts` and shared by the API, worker, portals and tests:

| Type                        | What it is                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `HealthStatus`              | Health response body                                                                                                                       |
| `ProblemDetails`            | RFC 9457 error body                                                                                                                        |
| `EventEnvelope`             | Async event envelope: `id`, dotted `type`, `schemaVersion`, `tenantId`, `occurredAt`, `correlationId`, `causationId?`, `actor?`, `payload` |
| `DecisionOutcome`           | `deny` · `require_step_up` · `require_approval` · `restrict` · `permit`                                                                    |
| `canonicalJson`, `digestOf` | JCS-style canonical serialisation and `sha256:` digests, with a golden-vector test                                                         |

The OpenAPI document is generated from code (`@nestjs/swagger`). Whether to move to contract-first before partner-facing endpoints is decision **ADR-014**.
