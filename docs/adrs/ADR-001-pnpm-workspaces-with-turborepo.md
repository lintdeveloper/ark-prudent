# ADR-001: pnpm workspaces with Turborepo

**Status:** Accepted — confirmed by the project brief; built in S1/session-1
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:** pnpm manages packages and links workspaces (`workspace:*`). Turborepo orchestrates builds, linting, type checking and tests with a dependency-aware, cached task graph.
- **Alternatives:** Nx (excluded by the brief); pnpm scripts alone, which have no task graph caching.
- **Evidence:** S1, S5, S10, S11 [V]. FULL TURBO 12/12 cached; per-app subgraph builds [E].
- **Trade-offs:** Turborepo needs declared outputs and env vars to cache correctly. A missing env declaration gives a stale cache hit, which is why `NEXT_PUBLIC_*` is hashed.
- **Implications:** Root scripts are thin `turbo run` wrappers. Each app keeps its own scripts, so `pnpm --filter <app> dev` works [E].
