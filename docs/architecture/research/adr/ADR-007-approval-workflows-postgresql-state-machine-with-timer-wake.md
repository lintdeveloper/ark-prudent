# ADR-007: Approval workflows: PostgreSQL state machine with timer wake-ups; Temporal deferred

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Approvals must survive restarts, expire, escalate, support quorum and separation of duties, cancel on revocation, and resume exactly once. Volumes are human-scale. A workflow engine that is optional and silently absent when unconfigured is worse than none [R].

## Options considered
(a) Temporal workflows. (b) BullMQ delayed jobs as the source of truth. (c) **A Postgres state machine as the authority, with BullMQ delayed jobs as wake-ups plus a `SKIP LOCKED` sweeper.**

## Decision (recommended)
Option (c).
- Each transition is a conditional UPDATE with its evidence event in the same transaction.
- Votes are unique per (request, person).
- Approval leads to a re-decision under current state; votes are bound to the action digest.
- Approvers are step-up authenticated human principals.
- Expiry means reject ("cancel, not block").

## Trade-offs
One store, the same as the evidence. No new runtime. Weak for multi-step compensating sagas.

## Risks
A lost Redis wake-up delays an expiry by at most one sweep interval (≤ 60 s). It cannot lose one.

## Conditions for reconsideration
Prudent orchestrates multi-step execute–verify–compensate flows across SaaS systems (E3 brokers). Adopt Temporal then, as a **hard** dependency, with workflow starts driven from the outbox, and Postgres still the system of record.
