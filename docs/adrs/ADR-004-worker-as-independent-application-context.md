# ADR-004: The worker is a Nest application context with an independent lifecycle

**Status:** Proposed — built in S1/session-1, awaiting owner acceptance
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:**
  - No HTTP server.
  - Liveness via a heartbeat file and `dist/healthcheck.js`.
  - Explicit SIGTERM handling: drain, close the pool, exit 0.
  - Code is shared only through packages.
- **Alternatives:** A worker with an HTTP health port (rejected: the brief says it is not another API); Nest's `enableShutdownHooks` (rejected: it ends the process by re-raising the signal, so the exit code is lost) [E].
- **Evidence:** e2e test relays an event, checks the heartbeat, and checks `SIGTERM` gives exit code 0 [E].
