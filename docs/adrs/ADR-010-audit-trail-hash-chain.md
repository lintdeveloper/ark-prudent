# ADR-010: The audit trail is a per-tenant hash chain, written in the same transaction and append-only

**Status:** Proposed — chain and append-only guard built in S1/session-1; nothing writes to it yet
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Context:** The assessment requires "basic activity tracking and auditability", and that published records have "a traceable history of creation, verification and subsequent amendments" (§6, §7).
- **Decision:**
  - Each audited change is appended to a per-tenant SHA-256 hash chain **inside the transaction that makes the change**, so the record and its audit entry commit together or not at all.
  - A lock on the chain head keeps sequence numbers gap-free.
  - Triggers refuse UPDATE, DELETE and TRUNCATE for every role, including the owner.
- **Evidence:** 5 integration tests and 4 unit tests; dropping the trigger or the head lock fails them [E].
- **Not yet built:** the domain events that write to it (report created, verified, published and amended; repayment recorded; alert raised), and an audit view in the portals.
- **Open (naming):** the tables are `evidence_events` and `evidence_chain_heads`. In Prudent Monitoring, "evidence" means the documents and photographs attached to a monitoring report. Rename these to `audit_*` with a new migration **before** the monitoring-evidence model is added, so the two never share a name.
