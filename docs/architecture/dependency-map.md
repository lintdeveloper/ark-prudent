# Dependency map

These are the workspace dependencies as declared in each `package.json`. External libraries are listed only where they shape the architecture.

```mermaid
flowchart BT
  contracts["@ark-prudent/contracts<br/>(zod)"]
  validation["@ark-prudent/validation<br/>(zod)"]
  auth["@ark-prudent/auth<br/>(argon2, zod)"]
  database["@ark-prudent/database<br/>(prisma 7, pg)"]
  apiclient["@ark-prudent/api-client"]
  ui["@ark-prudent/ui<br/>(react peer)"]

  database --> contracts
  apiclient --> contracts

  platform[prudent-platform] --> contracts
  platform --> validation
  platform --> auth
  platform --> database

  worker[prudent-worker] --> contracts
  worker --> validation
  worker --> database

  admin[prudent-admin-portal] --> apiclient
  admin --> contracts
  admin --> ui
  admin --> validation
  investor[investor-portal] --> apiclient
  investor --> contracts
  investor --> ui
  investor --> validation
  investee[investee-portal] --> apiclient
  investee --> contracts
  investee --> ui
  investee --> validation

  it[tests/integration] --> database
  e2e[tests/e2e] --> database
  e2e --> contracts
```

_Not drawn above, added since:_ `@ark-prudent/portal-kit` (portals → portal-kit → api-client, contracts, ui, validation), `@ark-prudent/market-data` (platform and worker), `@ark-prudent/telemetry` (platform and worker → validation), and `tools/sample-history` (→ api-client, contracts, database). Each `package.json` is the source of truth; `pnpm boundaries` enforces the rules below.

Arrows point from dependent to dependency. `typescript-config` and `eslint-config` are development dependencies of every workspace and are omitted.

## Turborepo subgraphs (observed)

| `turbo run build --filter=<app>` | Tasks                                                         |
| -------------------------------- | ------------------------------------------------------------- |
| `prudent-platform`               | 6: `db:generate` + contracts, validation, auth, database, app |
| `prudent-worker`                 | 5: `db:generate` + contracts, validation, database, app       |
| each portal                      | 5: contracts, validation, api-client, ui, app                 |

## Enforced rules (`pnpm boundaries`, `.dependency-cruiser.cjs`)

| Rule                   | Forbids                                                                                 | Proven by injection                                                     |
| ---------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `no-circular`          | Any import cycle                                                                        | —                                                                       |
| `no-app-to-app`        | `apps/X` → `apps/Y` (for example the worker reaching into API internals)                | Yes: worker → platform config                                           |
| `backend-not-frontend` | platform, worker, contracts, validation, auth or database → ui, api-client, react, next | Yes: worker → ui (with the dependency declared)                         |
| `packages-not-apps`    | `packages/*` → `apps/*`                                                                 | —                                                                       |
| `contracts-are-leaf`   | contracts → any other workspace package                                                 | Fired on a real (config) edge, which led to config files being excluded |
| `e2e-is-black-box`     | `tests/e2e` → `apps/*` source                                                           | Yes                                                                     |

**A pitfall that was fixed.** The first configuration **excluded** `/dist/` from the crawl. Workspace packages resolve to `dist`, so that silently deleted every cross-package edge: rules over package imports could never fire, and the run still printed "no violations". It now uses `doNotFollow` for `dist`, which keeps the edges and skips their contents. The edges cruised went from 193 to 289, and both package-level rules were then proven to fire.
