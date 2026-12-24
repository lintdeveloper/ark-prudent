# ADR-008: Transactional outbox in Postgres, a leased `SKIP LOCKED` relay and an inbox

**Status:** Proposed — built in S1/session-1, awaiting owner acceptance
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Evidence:** S7 [V]. Six integration tests, with an injection proof [E].
- **Deviation:** No Redis or BullMQ yet (contradiction C3).
- **Reconsider when:** measured relay lag or poll load justifies push wake-ups.
