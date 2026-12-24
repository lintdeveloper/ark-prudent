# ADR-005: PostgreSQL 17 with Prisma 7.10 (pinned)

**Status:** Accepted (PostgreSQL and Prisma, per the brief) — built in S1/session-1. The Prisma 7 pin is Proposed, awaiting owner acceptance
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:**
  - Prisma 7 with the `prisma-client` generator (CommonJS) and the `pg` driver adapter.
  - Plain-SQL migrations: generated DDL plus a hand-written invariants section.
  - `db:drift` guards the schema against the database.
- **Evidence:** The S12 page shows that Prisma 8 removes `$transaction` [V]. Drift check exits 0 [E].
- **Implications:** Upgrading to Prisma 8 is a planned migration. Its blast radius is `withTenantTx` and the worker's inbox transaction.
