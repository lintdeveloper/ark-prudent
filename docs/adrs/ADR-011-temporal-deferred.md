# ADR-011: No workflow engine (Temporal deferred)

**Status:** Proposed — nothing built, deferred by design
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Context:** Prudent's workflows are short state transitions on database rows: a monitoring report moves draft → verified → published; a risk alert moves raised → mitigated. None needs a durable, long-running orchestration.
- **Decision:** Implement these as state columns guarded in the database, with the worker for anything asynchronous (for example fetching commodity prices or raising alerts). Do not adopt Temporal or another workflow engine.
- **Evidence:** S8 [V]: durable execution earns its cost for multi-step processes that must resume after failure, which this scope does not have.
- **Reconsider when:** a workflow spans external systems and needs compensation on failure.
