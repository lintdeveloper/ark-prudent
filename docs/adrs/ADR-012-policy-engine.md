# ADR-012: Policy engine

**Status:** Requires approval — fail-closed port and deny-all binding built in S1/session-1
**Date:** 2026-12-24 · **Session:** S1/session-1

- **In place:** a `PolicyEngine` port and a fail-closed `PolicyEvaluator`. Errors, timeouts, reported evaluation errors and unknown outcomes all become **deny**. The only binding is `DenyAllPolicyEngine`.
- **Recommendation:** Cedar (`@cedar-policy/cedar-wasm`) in-process, per research ADR-005.
- **Blocks:** any real decision endpoint.
