# ADR-006: Add `packages/database` (a deviation from the confirmed tree)

**Status:** Proposed — built in S1/session-1, awaiting owner acceptance (a deviation from the confirmed tree)
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:** One package owns the Prisma schema, migrations and persistence primitives (tenant transaction, outbox, inbox, idempotency, evidence chain).
- **Why:** Both deployables need them. Without a shared package, the worker would have to import the API's internals, which the brief forbids. The outbox _writer_ (API) and _claimer_ (worker) must agree on one table contract.
- **Alternatives:**
  - Duplicate the schema in each app: two sources of truth.
  - Put it in `contracts`: that would mix I/O into a leaf package.
