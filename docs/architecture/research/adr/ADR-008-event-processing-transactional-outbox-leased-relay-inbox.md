# ADR-008: Event processing: transactional outbox, leased relay, inbox-idempotent consumers

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Notifications, webhooks, sealing triggers and integrations are asynchronous. The outbox must be written in the same transaction; the relay needs a lock and lease; consumer idempotency must be enforced, not commented; and dead-letter replay must be audited [R].

## Options considered
(a) Direct publish after commit. (b) **Outbox in Postgres, relay with `SKIP LOCKED` + lease to BullMQ per-consumer queues, inbox table per consumer, Postgres dead-letter table.** (c) A log broker (Kafka/Redpanda/NATS) now.

## Decision (recommended)
Option (b).
- The event envelope carries `schemaVersion`, `causationId`, `correlationId`, `actorRef` and `environment`.
- Unrouted events are parked.
- The public event catalogue is an allowlist, and each catalogued event is covered by an e2e test.
- **Evidence is never written through the outbox.** It is written in the same transaction, synchronously (ADR-010).

## Trade-offs
Simple and consistent; Redis remains a dependency. Ordering is per aggregate key only where a consumer declares that it needs it.

## Risks
Relay lag under burst. An outbox-age alert covers it.

## Conditions for reconsideration
Event volume or tenant demand for replayable streams warrants a log broker. Change the relay target; the outbox stays.
