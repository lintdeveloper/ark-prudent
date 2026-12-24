# ADR-002: Five independently buildable and deployable applications

**Status:** Accepted — confirmed by the project brief; built in S1/session-1
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:** `prudent-platform` (API), `prudent-worker`, `prudent-admin-portal`, `investor-portal`, `investee-portal`. Each has its own package, env, entry point, build and artefact.
- **Evidence:** S3 and S4 [V]. Each app builds alone, and each portal runs alone from `.next/standalone` in e2e [E].
- **Trade-offs:** Three similar portal scaffolds. Shared UI and API access go through packages, not copy-paste.
