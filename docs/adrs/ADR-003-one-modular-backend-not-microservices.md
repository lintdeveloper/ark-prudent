# ADR-003: One modular backend, not microservices

**Status:** Accepted — confirmed by the project brief; built in S1/session-1
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:** Domain modules are folders in one NestJS app. Boundaries are enforced by dependency-cruiser.
- **Evidence:** S9 [V]. Boundary rules proven by injection [E].
- **Trade-offs:** One database is a shared failure domain. Extraction later must go through module interfaces.
- **Reconsider when:** a component needs its own scaling or latency profile; the likely first is a gateway data plane.
