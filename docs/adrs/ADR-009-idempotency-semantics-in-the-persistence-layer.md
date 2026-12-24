# ADR-009: Idempotency semantics in the persistence layer

**Status:** Proposed — persistence layer built in S1/session-1; the HTTP interceptor is not built (the S1/session-5 writes are idempotent by business reference)
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Not yet built:** the generic `Idempotency-Key` HTTP interceptor.
- **S1/session-5:** the first mutating endpoints shipped **without** it, idempotent by business reference instead: re-sending a repayment with the same `reference`, amount and date returns the original (200, `replayed: true`), and a different amount or date is a 409; a transaction `reference` already used is a 409. This covers retries of the two writes that exist. The interceptor is still needed for writes without a natural key.
