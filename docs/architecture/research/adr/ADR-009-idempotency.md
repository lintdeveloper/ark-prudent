# ADR-009: Idempotency

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Agents retry, PEPs retry, approvals are clicked twice, and webhooks are redelivered. Required semantics: scope, request hash, and 409 / 422 / replay. Pitfalls to avoid: hashing the route template rather than the concrete resource, and a `pending` state with no lease [R].

## Options considered
(a) Client-optional keys. (b) **Required idempotency keys on decision and action endpoints, scoped `(tenant, environment, key)`, with the request hash over the concrete action digest, `pending` with a lease, and the stored decision replayed.**

## Decision (recommended)
Option (b).
- A retry with the same key and the same digest receives the **same decision**, not a re-evaluation under changed policy.
- The same key with a different digest returns 422.
- An in-flight duplicate returns 409 and the lease expires.
- Single-use semantics are enforced by unique indexes: token `jti` and the vote's (request, person).
- Dedup keys must name every dimension.

## Trade-offs
Deterministic retries; some storage cost (decision records are kept anyway).

## Risks
Clients that generate a new key per retry get new decisions. The SDK generates keys from the business id by default.

## Conditions for reconsideration
None anticipated.
