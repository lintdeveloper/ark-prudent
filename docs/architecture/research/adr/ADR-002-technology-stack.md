# ADR-002: Technology stack

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Brief candidates: TypeScript, NestJS, pnpm, PostgreSQL, Prisma, Redis, BullMQ, Temporal, OpenTelemetry, Docker, Vitest. Prudent relies heavily on row-level security with transaction-local settings, triggers, partitions, `SKIP LOCKED` claims and conditional atomic updates.

## Options considered
Data access: (a) Prisma; (b) **Kysely with plain-SQL migrations**; (c) Drizzle. Queues: (a) **BullMQ on Redis** for wake-ups and async jobs, with the outbox in Postgres; (b) pg-boss (Postgres only). Durable execution: (a) Temporal now; (b) **defer** (see ADR-007).

## Decision (recommended)
**TypeScript (strict), Node 24, NestJS, pnpm workspaces, PostgreSQL 16+, Kysely with forward-only SQL migrations, Redis + BullMQ (wake-ups, DPoP replay cache, invalidation), OpenTelemetry, Docker (digest-pinned), Vitest + Testcontainers, Playwright (console).** Cedar via `@cedar-policy/cedar-wasm` (ADR-005). Temporal is deferred.
Why Kysely over Prisma [R]: the critical code is SQL that Prisma cannot express in its schema anyway, so it would be raw-SQL calls in Prisma. These include RLS policies, append-only triggers, partition management, and `SET LOCAL` on every transaction. Known Prisma 7 pitfalls: P2002 errors without `meta.target`, and stale generated clients. Prisma remains workable: it supports interactive transactions and raw `set_config`. This is a preference, not a hard rule, and it is listed for approval.

## Trade-offs
Kysely: typed queries and no schema DSL; migrations are plain SQL that reviewers can read. Cost: fewer conveniences, and the team must be comfortable with SQL.

## Risks
Two runtimes for evidence tooling (Rust for `cedar-policy-symcc`, Go if Tessera is adopted later). Both are kept off the request path.

## Conditions for reconsideration
The team strongly prefers Prisma and accepts raw SQL for RLS and triggers, or measured Redis cost or complexity outweighs pg-boss.
