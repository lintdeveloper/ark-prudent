# ADR-019: Hosting targets

**Status:** Requires approval — Dockerfiles exist for all five apps; managed hosting recommended for the portals
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Available:** container images (Dockerfiles provided) or a managed platform for the portals.
- **Recommendation [R]:**
  - **Portals:** a managed Next.js host, with one project per portal and its root directory set to `apps/<portal>`. Pushes deploy, preview URLs come free, and `turbo-ignore` skips portals a commit did not touch. No image to build or ship. `Dockerfile.portal` remains the self-hosted fallback.
  - **API and worker:** containers (`Dockerfile.backend`). The worker is a long-running process with no HTTP port, which serverless and edge platforms do not host.
- **Data residency:** if Nigerian payment data is in scope, residency constrains the choice.
