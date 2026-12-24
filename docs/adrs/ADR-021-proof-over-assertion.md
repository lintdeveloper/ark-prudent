# ADR-021: Engineering practices: proof over assertion

**Status:** Proposed — applied since S1/session-1, awaiting owner acceptance
**Date:** 2026-12-24 · **Session:** S1/session-2

- **Decision:** Every control has a mechanism that enforces it and a test that has been seen to fail without it. Rules that exist only in documentation do not count.

| Practice                                                                         | Where it is applied                                                                | Why                                                          |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| API and worker as separate deployables sharing packages                          | ADR-004                                                                            | Different failure modes and scaling signals                  |
| Transactional outbox with `SKIP LOCKED`, leases, lease fencing and an inbox      | ADR-008                                                                            | Dual-write safety; safe on several replicas                  |
| Idempotency: replay / 409 / 422, hash over the concrete resource, lease takeover | ADR-009                                                                            | Retries are normal for agents                                |
| `APP_ENV` required, developer behaviour on an allowlist                          | ADR-016                                                                            | Staging must never inherit developer routes                  |
| Append-only, hash-chained evidence                                               | ADR-010                                                                            | Integrity against privileged writers                         |
| Schema drift check                                                               | `db:drift`, CI                                                                     | Schema and database diverge silently otherwise               |
| Injection proofs for every guard                                                 | [external-architecture-review.md](../architecture/external-architecture-review.md) | A test that has never failed proves nothing                  |
| `pull_request` CI trigger with no branch filter                                  | `ci.yml`                                                                           | Stacked PRs would otherwise run zero checks                  |
| Digest-pinned base images                                                        | Dockerfiles, compose                                                               | A reproducible answer to "which Node, which Postgres"        |
| Boundaries enforced by a tool in CI                                              | dependency-cruiser                                                                 | A documented boundary with no enforcement is worse than none |

**Ruled out:**

- Shared HMAC JWT secrets (asymmetric only here).
- Trusting a tenant header (the tenant comes from the token).
- Audit written after commit, or with failures swallowed (evidence is in the transaction).
- Skipping malformed policies (fail-closed here).
- Guards that allow undeclared routes (default-deny here).
- Test suites outside the standard commands (integration and e2e are explicit turbo tasks and CI jobs).
