# External architecture review

**Date:** 2026-12-24
**Scope:** This review checks the confirmed ARK Prudent architecture against primary documentation for the tools and patterns it uses. It covers repository shape, task orchestration, backend and worker separation, frontends, data access, reliability patterns and durable execution. It does **not** repeat the product research in [`research/`](research/).

## Evidence labels

| Label   | Meaning                                                          |
| ------- | ---------------------------------------------------------------- |
| **[V]** | Verified: quoted from the primary page named, read on 2026-12-24 |
| **[E]** | Executed: observed in this repository (command run, result seen) |
| **[R]** | Recommendation (our judgement)                                   |
| **[A]** | Assumption (not yet tested)                                      |

No claim below says that a particular company _uses_ a technology in production. Every source is documentation of a capability, and it is cited as such.

## Sources

| #   | Source                                                                                                 | Read?                                                           |
| --- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| S1  | pnpm, _Workspace_ (https://pnpm.io/workspaces)                                                         | Yes                                                             |
| S2  | NestJS, _CLI monorepo_ (https://docs.nestjs.com/cli/monorepo)                                          | **No.** HTTP 500 to the fetcher, and curl timed out             |
| S3  | Next.js, _Multi-Zones_ (https://nextjs.org/docs/app/guides/multi-zones)                                | Yes                                                             |
| S4  | Next.js, _Deploying_ (https://nextjs.org/docs/app/getting-started/deploying)                           | Yes                                                             |
| S5  | Turborepo, _Package and Task Graphs_ (https://turborepo.dev/docs/core-concepts/package-and-task-graph) | Yes                                                             |
| S6  | Nx, _Run Tasks_ (https://nx.dev/docs/features/run-tasks)                                               | Yes                                                             |
| S7  | AWS Prescriptive Guidance, _Transactional outbox_                                                      | Yes                                                             |
| S8  | Temporal, _Durable Execution_ (https://docs.temporal.io/durable-execution)                             | Yes, by curl (the fetch tool refused the domain)                |
| S9  | Martin Fowler, _Microservice Trade-Offs_                                                               | Yes                                                             |
| S10 | Turborepo, _Caching_                                                                                   | Yes                                                             |
| S11 | Turborepo, _Using environment variables_                                                               | Yes                                                             |
| S12 | Prisma, _Transactions_ (https://www.prisma.io/docs/orm/prisma-client/queries/transactions)             | Yes, by curl. The page now defaults to **Prisma ORM 8**; see §7 |

---

## 1. pnpm workspaces and monorepo organisation

**Evidence**

- "A workspace must have a pnpm-workspace.yaml file in its root." [V S1]
- With the `workspace:` protocol, "pnpm will refuse to resolve to anything other than a local workspace package." [V S1]

**Assessment**

- Every internal dependency uses `workspace:*` [E]. A missing local package therefore fails installation instead of silently resolving from the npm registry.
- `failIfNoMatch: true` is set [E]. S1 says this makes the CLI "exit with a non-zero code if no packages match the provided filters", so a mistyped `--filter` fails instead of "passing" after running nothing.
- pnpm 11 blocks dependency install scripts by default. `allowBuilds` lists each decision explicitly. Prisma and esbuild are allowed. Nest core, swc and the `@scarf/scarf` telemetry hook (pulled in by swagger-ui) are denied [E].
- pnpm's strict layout made one boundary visible by accident [E]. The worker could not resolve `@ark-prudent/ui` because the worker does not declare it as a dependency. An undeclared dependency simply does not exist for that package.

**Conclusion [R]:** The structure is appropriate. No change needed.

## 2. Turborepo task orchestration

**Evidence**

- "The Package Graph is the structure of your monorepo created by your package manager." [V S5]
- Under `"dependsOn": ["^build"]`, dependencies build first. A package without the task is a "Transit Node", so its own dependencies still run. [V S5]
- "Turborepo caches the file outputs of a task that are defined in the outputs key… If you do not declare file outputs for a task, Turborepo will not cache them." [V S10]
- "Strict Mode filters the environment variables available to a task's runtime." Also: "Turborepo does not load .env files into your task's runtime." [V S11]

**Assessment**

`turbo.json` contains these tasks:

| Task                           | Configuration                                                                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `build`                        | Depends on `^build` and `db:generate`. Outputs are `dist/**` and `.next/**` minus `.next/cache`. Spec files and `.env*` are excluded from inputs. `NEXT_PUBLIC_*` variables are hashed, because they are inlined into client bundles |
| `typecheck`, `lint`, `test`    | Cacheable, with no file outputs (logs are replayed)                                                                                                                                                                                  |
| `test:integration`, `test:e2e` | `cache: false`. Database URLs passed through, not hashed                                                                                                                                                                             |
| `db:generate`                  | Cacheable. Inputs are the schema and config; output is the generated client                                                                                                                                                          |
| `db:migrate:deploy`            | `cache: false`. Not part of any pipeline                                                                                                                                                                                             |
| `dev`, `start`                 | `persistent: true` and `cache: false`                                                                                                                                                                                                |

Behaviour observed:

- **Caching [E]:** A repeated `pnpm build` reported `12 cached, 12 total … FULL TURBO` in 189 ms. The very first rebuild after the first-ever portal builds missed 3 of 12, because Next.js writes files into each portal on its first build. It was stable after that.
- **Subgraph builds [E]:** `turbo run build --filter=<app>` builds only that app's subgraph: 6 tasks for `prudent-platform`, 5 for each of the others.
- **Secrets [R]:** Cached tasks never receive secrets as hashed inputs. Database URLs are pass-through on uncached tasks only.

**Nx alternative [V S6].** Nx offers the same core model:

| Capability         | Nx wording                                              |
| ------------------ | ------------------------------------------------------- |
| Task graph         | "Nx creates a task graph whenever you run tasks."       |
| Dependencies first | `^build` means "run the target on project dependencies" |
| Caching            | Results are cached                                      |

The brief rules Nx out, and the sources give no reason to revisit that.

**Conclusion [R]:** Turborepo is configured appropriately.

**Not configured: remote cache.** No account or token exists for it. Without one, CI does not share a cache with developers. This is a decision with a cost and is listed in [architecture-decisions.md](architecture-decisions.md).

## 3. NestJS application organisation

**Evidence:** The Nest monorepo page (S2) **could not be read**. Nest's own "monorepo mode", where one `nest-cli.json` governs several apps, is therefore **not assessed from source**.

**What was done [E]:**

- Each Nest app is a normal pnpm workspace package with its own `nest-cli.json`, used only for `nest start --watch`.
- Builds use plain `tsc`.
- Turborepo orchestrates the builds, not the Nest CLI.

This keeps a single orchestrator (Turborepo), as the brief requires, and avoids two tools both claiming the workspace.

**Conclusion [R]:** Keep one Nest app per workspace package. Re-read S2 before anyone proposes Nest monorepo mode.

## 4. Next.js: three independent applications

**Evidence**

- Multi-zones let you "develop and deploy each of the applications independently." [V S3]
- "Next.js can be deployed as a Node.js server, Docker container, static export, or adapted to run on different platforms." [V S4]
- Standalone output builds "a minimal, production-ready Docker image with only the required runtime files". [V S4]

**Assessment**

- Each portal has its own `package.json`, `next.config.ts`, `.env.example`, port, `build` and `start` scripts, and `output: 'standalone'`. `outputFileTracingRoot` points at the monorepo root, so workspace packages are traced into the bundle.
- The e2e suite starts **each portal from its standalone server alone**, against a running API, and asserts on its own health endpoint and its rendered page [E].
- **Multi-zones are not used.** The three portals serve different audiences on, presumably, different hostnames. Multi-zones solve a different problem: one domain split across apps. [R]
- Pages are `force-dynamic` and read env at request time. One build artefact can then be promoted between environments, and the build does not need a running API [E].

**Conclusion [R]:** The three apps are independently buildable and deployable, as verified. Their hosting targets still await a decision (Vercel or a container platform).

## 5. API and worker separation

**Evidence:** No primary source among S1–S12 prescribes this. Our reasoning [R]:

- The worker's failure modes differ from the API's: long batches, poison messages, back-pressure.
- So does its scaling signal (queue depth, not request rate).
- Separate deployables keep a stuck job from consuming request-serving capacity.

**Implementation [E]**

- `prudent-worker` boots `NestFactory.createApplicationContext`: dependency injection, config validation and logging, with **no HTTP server**.
- Liveness is a heartbeat file. The relay writes it after each successful poll cycle, and `dist/healthcheck.js` exits non-zero when it is stale.
- The worker shares code with the API only through `packages/*`. dependency-cruiser enforces `no-app-to-app`, and a deliberately injected worker→API import was caught.
- On SIGTERM the worker stops claiming, drains the in-flight batch (bounded), closes its pool and **exits 0** [E, e2e]. An earlier version relied on Nest's `enableShutdownHooks`, which re-raises the signal so the process ended "killed by SIGTERM" (`code=null`). The e2e test caught it, and both apps now close explicitly.

**Conclusion [R]:** An independent deployment lifecycle is justified and implemented.

## 6. Modular monolith versus microservices

**Evidence**

- "Microservices reinforce modular structure, which is particularly important for larger teams." [V S9]
- "Distributed systems are harder to program, since remote calls are slow and are always at risk of failure." [V S9]
- "Maintaining strong consistency is extremely difficult for a distributed system." [V S9]
- "You need a mature operations team to manage lots of services." [V S9]

**Assessment**

Prudent's core invariant is that a decision, its limits, its approval state and its evidence **commit together**. In one database transaction that costs nothing. Across services it becomes a saga with compensations. Domain modules are therefore folders in one NestJS app, and the boundaries Fowler credits microservices with are enforced at build time instead:

- `pure-domain-modules`: approvals and enforcement cannot import Nest, Prisma or the database package.
- `no-app-to-app`.
- `backend-not-frontend`.

Each rule was proven by injection [E].

**Conclusion [R]:** A single modular backend is preferable now. The first credible extraction candidate is a gateway or MCP data plane with its own latency profile; see [research ADR-001](research/adr/ADR-001-modular-monolith-with-separate-api-and-worker-applications.md).

## 7. PostgreSQL and Prisma

**Evidence**

- S12 now opens with "Prisma ORM 8 is here. The docs now default to Prisma ORM 8." [V]
- S12 also says "Prisma ORM 8 has no `$transaction`". [V]
- Prisma 8 documentation also introduces "contract authoring" and a "migration graph". [V]

**Implementation [E]**

- **Version and generator:** Prisma **7.10.1** (client, CLI and `@prisma/adapter-pg`), using the `prisma-client` generator with output into `packages/database/src/generated` (CommonJS).
- **Connection:** through a `pg` pool with `application_name` and `statement_timeout` set.
- **Raw SQL:** RLS context, `FOR UPDATE SKIP LOCKED` claims and conditional updates use `$queryRaw` tagged templates, which are parameterised.
- **Migration:** one migration. Part 1 is generated by `prisma migrate diff --from-empty`. Part 2 is hand-written: CHECKs, roles, grants, RLS and triggers.
- **Drift check:** `db:drift` compares `schema.prisma` with the migrated database. It exited 0 [E].

**Conclusions [R]**

- The confirmed choice (Prisma) holds. It supersedes the blueprint's lean towards Kysely (research ADR-002).
- **Pin Prisma 7.** Upgrading to 8 changes the transaction API that `withTenantTx` and the worker's inbox transaction rely on. Treat it as a planned migration, not a dependency bump. Today `$transaction` is called in exactly two places in `packages/database` and `apps/prudent-worker`, so the change is contained.

## 8. Transactional outbox and event processing

**Evidence**

- "The transactional outbox pattern resolves the dual write operations issue." [V S7]
- "Do not send out an event notification if the transaction is rolled back." [V S7]
- "We recommend that you make the consuming service idempotent by tracking the processed messages." [V S7]
- "Send messages or events in the same order in which the service updates the database." [V S7]

**Implementation and proof**

| Behaviour                                                                                                            | Where                                              | Proof                              |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------- |
| Event enqueued in the caller's transaction; a rolled-back transaction leaves no event                                | `enqueueOutboxEvent(tx, …)`                        | Integration test [E]               |
| Concurrent claimers get disjoint batches covering every event                                                        | Claim with `FOR UPDATE SKIP LOCKED` plus a lease   | Integration test [E]               |
| An expired lease is reclaimable, so a crashed worker's events are not lost                                           | Lease expiry                                       | Integration test [E]               |
| A worker whose lease expired cannot mark the event published                                                         | `published`/`failed` updates fenced on `locked_by` | Integration test [E]               |
| Retries use exponential back-off with full jitter; at the attempt limit the event is parked as `dead`, never dropped | Retry policy                                       | Integration test [E]               |
| A consumer's effect and its receipt commit together, so redelivery is a no-op per consumer                           | `inbox_receipts`                                   | Integration test and unit test [E] |
| Removing the lease condition fails two tests                                                                         | Injection                                          | [E]                                |

**Ordering:** ordering is per claim batch (`available_at, created_at`), not strictly per aggregate. S7's ordering guidance matters for consumers that need it. None exist yet, so this is a known gap.

**Redis and BullMQ:** not adopted. Postgres polling at 1 s with `SKIP LOCKED` is sufficient for the foundation's volumes [A]. That keeps one fewer stateful dependency. Research ADR-008 proposed BullMQ for wake-ups; this is a deliberate, recorded deviation.

## 9. Idempotency and retries

**Implementation [E]:** `beginIdempotency` / `completeIdempotency`, scoped to tenant and key.

| Request                            | Result                      |
| ---------------------------------- | --------------------------- |
| Same key, same request hash        | Replays the stored response |
| Same key, different hash           | Conflict                    |
| Key held and its lease is live     | In progress                 |
| Key held but the lease has expired | Takeover                    |

Integration tests prove one effect under 8 concurrent first requests [E].

**Not yet built:** an HTTP-layer interceptor, which would read `Idempotency-Key` and compute the request hash from the concrete action. Nothing mutating exists to protect yet.

## 10. Audit evidence and observability

**Evidence quality [E]**

- Evidence is a per-tenant hash chain, appended **inside** the business transaction.
- A row lock on the chain head makes `seq` gap-free under 20 concurrent appends.
- Append-only triggers refuse UPDATE, DELETE and TRUNCATE **for the schema owner**. Runtime roles are refused earlier, by grants.

Each guard was injected and its tests failed:

| Injection         | Result                         |
| ----------------- | ------------------------------ |
| RLS disabled      | 4 of 6 isolation tests failed  |
| Trigger dropped   | The owner-mutation test failed |
| Head lock removed | The concurrency test failed    |

**Observability [E]**

- Structured JSON logs (pino) with a correlation id. A client's `x-request-id` is accepted only if it is safe, otherwise a new one is minted. The id is echoed on responses and included in problem details.
- Authorization headers and cookies are redacted.
- **Not implemented:** OpenTelemetry traces and metrics (a gap). Logs are never treated as evidence.

## 11. Durable workflow execution: is Temporal justified now?

**Evidence**

- "Durable Execution lets you write your code as though failures don't exist." [V S8]
- "When a failure occurs, execution resumes where it left off." [V S8]
- "Permanent failures never go away on their own… [it] keeps the operation's state so that the operation resumes once someone fixes the cause." [V S8]

**Assessment [R]:** The foundation's long-running flows are human approvals: wait, expire, escalate. That is a state machine over few rows, which Postgres plus a timer sweep handles without a new runtime (research ADR-007). Temporal earns its cost when Prudent orchestrates **multi-step external execution with compensation** (E3 brokers that execute, verify and compensate). That is not in this milestone.

**Conclusion:** Not now. Remain a future option, adopted as a hard dependency if used, never optional and silently absent. This is recommended but not approved.

---

## Summary of review outcomes

| Question                                                          | Outcome                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is the pnpm monorepo appropriately structured?                    | Yes [E]                                                                                                                                                                                                                                                                                                                                                                                |
| Should all five apps stay independently buildable and deployable? | Yes. Each builds alone and each portal runs alone from its standalone output [E]                                                                                                                                                                                                                                                                                                       |
| Single modular backend versus microservices?                      | Single modular backend, with boundaries enforced by tooling [E/R]                                                                                                                                                                                                                                                                                                                      |
| Should the worker have an independent deployment lifecycle?       | Yes, implemented with graceful drain [E]                                                                                                                                                                                                                                                                                                                                               |
| Are shared packages justified by actual reuse?                    | Mostly. Every package except `auth` has two or more consumers, or exists to stop an import across apps. `auth` has **one consumer today** (`prudent-platform`) and is kept as a package because the brief lists it and the portals' sessions will need it. If portal authentication is decided differently, fold it back into the platform. See [dependency-map.md](dependency-map.md) |
| Is Turborepo configured appropriately?                            | Yes. Remote cache not configured                                                                                                                                                                                                                                                                                                                                                       |
| Is Temporal necessary now?                                        | No; keep it as a future option [R]                                                                                                                                                                                                                                                                                                                                                     |
