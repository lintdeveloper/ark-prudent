# ADR-010: The audit trail is a per-tenant hash chain, written in the same transaction and append-only

**Status:** Accepted — built in S1/session-1; renamed to `audit_*` and first written to in S1/session-5; accepted by the owner in S1/session-31; running in the assessment demo, not in production; amended by ADR-032; portal screen S1/session-31; amended by ADR-039 (sealing)
**Amended by ADR-039:** the chain alone cannot catch the table owner rewriting a record and recomputing every later hash. Verification now also checks signed seals of the chain head, made by the worker with a key the database never holds. The chain, its triggers and its writing are unchanged.
**Amended by ADR-032:** reads narrowed by RLS: investors and investees read only party activity on transactions they can see; writing and the chain unchanged.
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Context:** The assessment requires "basic activity tracking and auditability", and that published records have "a traceable history of creation, verification and subsequent amendments" (§6, §7).
- **Decision:**
  - Each audited change is appended to a per-tenant SHA-256 hash chain **inside the transaction that makes the change**, so the record and its audit entry commit together or not at all.
  - A lock on the chain head keeps sequence numbers gap-free.
  - Triggers refuse UPDATE, DELETE and TRUNCATE for every role, including the owner.
- **Evidence:** 5 integration tests and 4 unit tests; dropping the trigger or the head lock fails them [E].
- **Written by (S1/session-5):** `transaction.created` and `repayment.recorded`, each in the same transaction as the change, through `AuditTrailService.record(tx, scope, …)`.
- **Built since:** report lifecycle events (`monitoring_report.drafted`, `.submitted`, `.returned`, `.published`, `.superseded`, …), alert, recommendation and milestone events, the admin portal's audit view with chain verification (S1/session-31), the seal (ADR-039) and the offline export (ADR-042). _This line said "not yet built" until S1/session-46._
- **Naming (resolved in S1/session-5):** the tables were `evidence_events` and `evidence_chain_heads`, which collided with Prudent Monitoring's "evidence" (documents and photographs on a report). Migration `20261225090000_audit_trail_rename` renamed them to `audit_events` and `audit_chain_heads`, with their constraints, index, triggers and guard function, before any monitoring-evidence model exists. The earlier migrations are unchanged.
