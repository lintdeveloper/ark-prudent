# ADR-009: Idempotency semantics in the persistence layer

**Status:** Accepted — persistence layer S1/session-1; business-reference writes S1/session-5; `Idempotency-Key` on the five money writes S1/session-34 (ARK-36); running in the assessment demo, not in production
**Date:** 2026-12-24 · **Sessions:** S1/session-1, S1/session-5, S1/session-34

## Context

A client that sends a write and loses the response (a timeout, a dropped connection, a crash) cannot
tell whether the write happened. On a money write the safe retry must neither apply it twice nor
answer the retry with an error that hides the first success.

Two kinds of protection exist:

1. **By business reference (S1/session-5).** A repayment, a reversal and a transaction carry a
   reference the client chooses. Re-sending a repayment or reversal with the same reference and the
   same details returns the original (200, `Idempotent-Replayed: true`); other details are a 409
   `idempotency_key_reused`. A transaction reference already used is a 409 `reference_taken`.
2. **By `Idempotency-Key` (S1/session-34).** Needed for writes with no natural key. Without it, a
   retried amendment is refused as "nothing would change", and a retried close as
   `transaction_closed`, so the client learns of a failure that was in fact a success.

## Decision

### Persistence (S1/session-1)

`idempotency_records`, keyed by **tenant + key**, row-level secured per tenant.
`beginIdempotency` / `completeIdempotency` (`packages/database/src/idempotency.ts`):

| A request with a key that is…           | Outcome                                                   |
| --------------------------------------- | --------------------------------------------------------- |
| new                                     | `started`: do the work, then complete it                  |
| known, same request, completed          | `replay` of the stored result, never a second effect      |
| known, a different request              | `conflict`: `idempotency_key_reused` (409)                |
| known, same request, still in its lease | `in_progress`: `idempotency_in_progress` (409, retryable) |
| known, lease expired, not completed     | taken over: `started`                                     |

The request hash covers the concrete resource (ids, not the route template), or two different
requests would collide.

### The header (S1/session-34, ARK-36)

- **Where it applies.** `@Idempotent()` routes: open a transaction, amend it, record a repayment,
  reverse one, close a transaction. The header is optional; without it a route behaves as before.
  It is not read on any other route.
- **The fingerprint** of a request is a SHA-256 over its canonical JSON (`canonicalJson`): the verb,
  the concrete path, the query, the caller's identity and the body. The same key with any of them
  different is `idempotency_key_reused`. Another person reusing a key never receives the first
  person's result.
- **The key** is 1 to 128 visible ASCII characters (the column is `VARCHAR(128)`), sent once. A
  malformed key is refused `validation_failed`, never ignored: a client that believes it is
  protected must not silently be unprotected.
- **Atomicity: the claim is made in the request's own transaction.** The interceptor puts the key
  in an `AsyncLocalStorage`. `MembershipService.asMember` opens every request's tenant transaction,
  and it claims the key there and completes it with the result before commit. The key's record and
  the effect therefore commit together or not at all:
  - a request that fails rolls back its claim with its effect, so its key is free for a corrected retry;
  - a concurrent request with the same key waits on the first's uncommitted row, then replays what it committed;
  - there is no crash window between "effect committed" and "key recorded", which a claim in a transaction of its own would leave open.
- **What is stored** is the use-case's result, as JSON. A replay hands it to the same controller,
  so the status and body are built the same way. The response adds `Idempotent-Replayed: true`,
  and the status is the original's (201 for a create, 200 for a close), as Stripe does.
  `response_status` records the route's status.
- **A body the fingerprint cannot represent exactly**, such as an integer beyond 2^53 or `1e400`, is
  refused `400 validation_failed`, the same answer the route gives without a key. It is never a
  retryable 500.
- **The `in_progress` and lease-takeover outcomes cannot occur over HTTP.** The claim and its
  completion commit together, so no committed row is ever left in progress. A concurrent sender
  waits on the row lock instead. Both outcomes remain in the persistence layer for a caller that
  claims in a transaction of its own.
- **One claim per request.** Only the request's first tenant transaction takes the key. The five
  money writes each run in exactly one.

## Consequences

- Any client can retry a money write after a timeout by resending it with the same key. The
  TypeScript client takes `{ idempotencyKey }` on the five methods.
- The two protections compose. A retry with the key replays the first response, whatever that was,
  including a business-reference replay.
- **Deferred by design:**
  - **Keys are kept indefinitely.** There is no expiry or sweep yet: `prudent_app` has no DELETE on
    the table. Stripe prunes after 24 hours. Add a worker sweep, with its own grant, when the table's
    size matters.
  - **The portal does not send keys.** Its forms submit once per click, and the business rules
    already refuse a duplicate open, repayment, reversal or close. A double-submitted amendment is
    refused as "nothing would change", not applied twice.
  - **Writes other than these five are not covered**, for example reports, alerts and organisations.
    Most are protected by their own state machine (`report_not_editable`, `alert_already_resolved`).

## Proof (ADR-021)

- **Unit:**
  - `idempotency.spec.ts`: claim, store, replay, conflict, in progress, no record on failure, one claim per request.
  - `idempotency.interceptor.spec.ts`: every fingerprint dimension, and key validation.
  - api-client: the header is sent only when a key is given.
- **Integration:** `idempotency.int.spec.ts`, the persistence semantics against PostgreSQL.
- **E2e:** `idempotency-key.e2e.spec.ts`, which asserts on rows:
  - each money write retried with its key has one effect and an identical replay, while the same retry without the key is refused;
  - a reused key is refused for another amount, route or person;
  - a failed request leaves no record;
  - five concurrent sends make one amendment;
  - keys are per tenant;
  - a malformed key is a 400.
- **Proven by injection:**
  - removing the claim from `asMember`;
  - a replay that re-runs the work;
  - a fingerprint without the caller.

  Each one fails the e2e.
