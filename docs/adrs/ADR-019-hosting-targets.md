# ADR-019: Hosting targets

**Status:** Requires approval for production — the assessment demo runs on one host behind an existing Traefik (S1/session-40, `infrastructure/deployment/single-host`); the production target is still open

**Demo deployment (S1/session-40).** The assessment needs a live app, so the five applications and
PostgreSQL run as one Compose stack on a single Linux host that already runs Traefik
([single-host runbook](../../infrastructure/deployment/single-host/README.md)). It keeps what
ADR-036 and ADR-037 require of any host:

- PostgreSQL publishes no port, accepts TLS only, and every client verifies its certificate and
  name;
- migrations run as a non-superuser owner;
- secrets are generated on the host, outside the source tree, and never enter an image;
- HSTS is set at the edge.

PostgreSQL has no internet route. The API and the portals share the proxy's network, which has one
and is shared with other stacks on the host: a dedicated proxy would close that.

**Still open for production:**

- one database on the same machine as the apps, with no managed backups or failover;
- a free DuckDNS name rather than a domain Prudent owns;
- no data-residency decision.

Managed hosting is recommended for the portals. ADR-037 (S1/session-21) also gives the acceptance test to run on the chosen host.
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Available:** container images (Dockerfiles provided) or a managed platform for the portals.
- **Recommendation [R]:**
  - **Portals:** a managed Next.js host, with one project per portal and its root directory set to `apps/<portal>`. Pushes deploy, preview URLs come free, and `turbo-ignore` skips portals a commit did not touch. No image to build or ship. `Dockerfile.portal` remains the self-hosted fallback.
  - **API and worker:** containers (`Dockerfile.backend`). The worker is a long-running process with no HTTP port, which serverless and edge platforms do not host.
- **Data residency:** if Nigerian payment data is in scope, residency constrains the choice.
