# ADR-024: API response envelope, errors and money on the wire

**Status:** Accepted — chosen in S1/session-6; not built yet
**Date:** 2026-12-24 · **Session:** S1/session-6
**Supersedes / amends:** replaces the unrecorded RFC 9457 problem-details format in
`packages/contracts/src/problem.ts` and the bare-resource success responses built in S1/session-1 to
S1/session-5. Amends ADR-023's wire shapes (field names only).

## Context

- The error format (RFC 9457 problem details) was written into code in S1/session-1 without a
  recorded decision or a comparison. It also misused the RFC: `type` was always `about:blank`, while
  `title` carried our own text, where §4.2.1 expects the HTTP status phrase.
- Success responses were not uniform: some bare resources, some ad-hoc wrappers
  (`{ repayment, outstandingPrincipal, replayed }`), bare arrays for lists with no room for paging, and
  `replayed` on one endpoint only.
- Money fields carried a unit suffix (`amountKobo`), which most payment APIs do not.
- The owner works with, and chose, Paystack's response style.

## Options compared (S1/session-6)

| Option                                            | Shape                                                 | Verdict                                                                             |
| ------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| RFC 9457 problem details (IETF; Zalando rule 176) | flat `type`, `title`, `status`, `detail` + extensions | Not chosen: unfamiliar to the owner; errors only, so success stays non-uniform      |
| Stripe / Microsoft / Google                       | `{ error: { code, message, … } }`                     | Not chosen: wraps errors only                                                       |
| Bare resources plus rules                         | resource on success, flat error                       | Not chosen: uniform per type, not at the top level                                  |
| **Paystack**                                      | `{ status, message, data }` on every response         | **Chosen**: one top-level shape for every response, familiar to Nigerian developers |

## Decision

### 1. Every response has the same top level

| Field       | Success                                           | Error                                                                                     |
| ----------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `status`    | `true`                                            | `false`                                                                                   |
| `message`   | A short human sentence, e.g. "Repayment recorded" | What went wrong, safe to show a user                                                      |
| `data`      | The resource, or an array for lists               | absent                                                                                    |
| `meta`      | Lists: paging. Otherwise absent                   | Optional machine-readable values from the message                                         |
| `code`      | absent                                            | Stable snake_case identifier. **Clients branch on this, never on `message`**              |
| `fields`    | absent                                            | Validation only: `[{ field, code, message }]`; nested fields as `a.b.c`                   |
| `retryable` | absent                                            | `true` only where repeating the request can succeed (429, `idempotency_in_progress`, 500) |
| `requestId` | absent (it is in the header)                      | The id to quote to support                                                                |

- The HTTP status stays meaningful (200, 201, 400, 401, 403, 404, 409, 410, 422, 429, 500); `status` mirrors it as a boolean.
- Every response carries an `x-request-id` header.
- `Content-Type: application/json` throughout.

### 2. Success

```json
201
{ "status": true, "message": "Transaction created",
  "data": { "id": "0194…55", "reference": "TX-HORIZON-MAIZE", "currency": "NGN",
            "capitalDeployed": "3000000000", "createdAt": "…", "updatedAt": "…", "…": "…" } }
```

Lists, with cursor paging in `meta`:

```json
200
{ "status": true, "message": "Transactions retrieved",
  "data": [ { "id": "0194…55", "…": "…" }, { "id": "0194…71", "…": "…" } ],
  "meta": { "perPage": 50, "nextCursor": null } }
```

`nextCursor: null` means the last page; otherwise send `?cursor=…&perPage=…`.

Rules for what goes inside `data`:

1. **A resource** carries `id`, `createdAt` and `updatedAt`.
2. **A create or an action** returns the resource it created or changed: repaying returns the
   repayment; revoking or resending returns the invitation. No ad-hoc wrappers.
3. **Side effects are nested by name**: the repayment carries
   `"transaction": { "id", "reference", "outstandingPrincipal", "currency" }`.
4. **Replays** return 200, the original `data`, and the header `Idempotent-Replayed: true`, on every
   idempotent endpoint. The `replayed` body field is removed.
5. **Views** (`/v1/me`, exposure) are single objects in `data`.

### 3. Errors

```json
422
{ "status": false, "message": "₦20,000,000.00 is more than the ₦18,000,000.00 still outstanding on TX-HORIZON-MAIZE.",
  "code": "repayment_exceeds_outstanding",
  "meta": { "outstandingPrincipal": "1800000000", "attempted": "2000000000", "currency": "NGN" },
  "requestId": "01JG8Z4KE0" }
```

```json
400
{ "status": false, "message": "2 fields need attention.", "code": "validation_failed",
  "fields": [ { "field": "amount", "code": "too_small", "message": "Must be greater than 0." },
              { "field": "organizationId", "code": "not_allowed", "message": "This field is not allowed." } ],
  "requestId": "01JG8Z4K2M" }
```

- **One catalogue** of codes in `packages/contracts` (code → HTTP status, default message, retryable).
  Adding a code is additive; renaming one is a breaking change.
- **Better Auth errors** (ADR-013) are translated into this shape at the `/v1/auth` mount, e.g.
  `INVALID_EMAIL_OR_PASSWORD` → `401 invalid_credentials`. Its success responses are wrapped too.
- **Unexpected errors** answer `500 internal_error` with a generic message. Stack traces, SQL and
  internal messages never reach the client; the full error is logged under the same `requestId`.

### 4. Money on the wire

- **Every amount is an integer in the currency's smallest unit (kobo for NGN), sent as a string of
  digits**, with `currency` in the same object. Stated once in the API docs, not on field names:
  `amount`, `capitalDeployed`, `principalRepaid`, `outstandingPrincipal`, `procurementPrice`,
  `projectedSalePrice`.
- **Inside the system it is `bigint`**: Postgres `BIGINT`, TypeScript `bigint`, exact integer arithmetic,
  no floating point. JSON has no BigInt type; `JSON.stringify` throws on one, and JSON numbers are
  exact only to 2^53 (about ₦90 trillion in kobo) and round silently above it. The string is how a
  bigint travels.
- **Input** must match `^[0-9]{1,19}$`, be greater than 0 and at most the BIGINT maximum. `"12.5"`,
  `"-3"`, `"1e9"` and JSON numbers are refused with `400 validation_failed`, field code `invalid_amount`.
- Database columns keep their `_kobo` names; only the wire names change.

## Consequences

- One shape to parse for every response, including auth.
- `status` duplicates the HTTP status. Accepted for familiarity; clients may use either.
- OpenAPI schemas and generated clients wrap every payload in the envelope; a shared generic
  envelope schema keeps that to one definition.
- **Breaking change to every existing endpoint.** There are no external consumers yet (pre-release),
  so it is made now, before the portals are built against the old shapes.

## Verification

- **Unit:** every catalogue code has a status and default message; the envelope helpers; money
  parsing refuses decimals, negatives, exponents and numbers.
- **E2E:** the existing 50 tests move to the envelope with **no drop in count**; a test asserts every
  response in the suite (success and error) matches the envelope schema; a Better Auth error comes back
  in our shape; a replay carries `Idempotent-Replayed: true`; a 500 leaks no internal message.
