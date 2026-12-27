# ADR-029: One handler per use case, called by a thin HTTP layer, in four layers per module

**Status:** Accepted — built in S1/session-13 and merged to develop (PR #8); running in the assessment demo, not in production
**Date:** 2026-12-25 · **Session:** S1/session-13
**Supersedes / amends:** amends ADR-025 §5 and §10: the "service" that saved an aggregate and
recorded its events is now a use-case handler, and the boundary rules grow from two to five. The
rest of ADR-025 (shared kernel, value objects, aggregates, repositories, the database as backstop,
reads as SQL read models) stands unchanged.

## Context

- After session 12 the API had a domain layer (ADR-025) but no application layer. Each module had
  one service that held every operation for that module: `MonitoringService` had nine,
  `InvitationsService` six plus its SQL. Controllers sat at the module root beside guards, read
  models and storage adapters. You had to read a whole service to find one operation, and nothing
  stopped a controller from importing a repository.
- The owner asked for the shape used in their other NestJS services: Truztcube Gateway has
  `application/use-cases/{commands,queries}/<name>/` with a `<name>.command.ts` (or `.query.ts`), a
  `<name>.handler.ts` implementing `IUseCase<Request, Response>` and called directly by a controller
  under `presentation/http/controllers/`. It has no command bus.
- Two pressures pull the other way. A bus (`@nestjs/cqrs`) adds indirection with no benefit for
  synchronous, single-process calls. Class DTOs would duplicate the zod contracts that the portals
  already share (ADR-024).

## Options

| Option                                                     | Verdict                                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Keep one service per module                                | Rejected: operations are hard to find, and the HTTP layer can reach storage unnoticed       |
| `@nestjs/cqrs` command and query buses                     | Rejected: a bus for in-process synchronous calls only hides the call graph                  |
| **One handler per use case, called directly; four layers** | **Chosen**: the owner's existing convention, one file per operation, rules a tool can check |
| Class DTOs with `class-validator` for requests             | Rejected: the zod contracts are the single source of truth for API and portals (ADR-024)    |

## Decision

1. **Four layers per module**, under `apps/prudent-platform/src/modules/<module>/`:
   - `domain/`: aggregates, value objects, repository interfaces and pure domain services (ADR-025),
     for example `transactions/domain/exposure.ts` and `market/domain/valuation.ts`;
   - `application/`: use cases, application ports (`application/ports/evidence-storage.port.ts`)
     and the helpers use cases share (`report-access.ts`, `transaction-valuer.ts`,
     `invitation-mailer.ts`);
   - `infrastructure/`: repositories and SQL read models under `persistence/`, plus adapters
     (`storage/`, Better Auth, the rate limiter);
   - `presentation/http/`: controllers, guards, decorators.
     The module root holds only `<module>.module.ts`.
2. **One handler per use case.** Each one lives at
   `application/use-cases/{commands,queries}/<kebab-name>/`, as a `<name>.command.ts` or
   `<name>.query.ts` (a class of `readonly` fields; the actor comes first) and a `<name>.handler.ts`
   (`@Injectable()`, `implements IUseCase<TInput, TOutput>` from
   `src/application/ports/use-case.interface.ts`). There are 46: 23 commands and 23 queries, across
   alerts, monitoring, transactions, organizations, market, identity and invitations.
3. **Called directly, no bus.** A controller injects the handlers it needs and calls
   `handler.execute(new XCommand(...))`. One use case may call another directly: publishing a report
   runs `EvaluatePublishedReportHandler` in the same database transaction (A2).
4. **Feature controllers are thin.** The controllers in `modules/*/presentation/http/` parse input with the zod contract (`parseInput`), call one handler,
   and shape the HTTP response: pagination, status code, the `Idempotent-Replayed` header, the
   download headers. They hold no rules and import no storage. The health controller
   (`src/health/`) is outside the modules and runs `SELECT 1` itself, which is what a readiness
   probe is for.
5. **Shared application services stay services.** `MembershipService` (the unit of work as the
   caller), `AuditTrailService` (now with `recordEvents`, so every handler records its aggregate's
   events the same way), `TenancyService`, `SessionIssuer` (opens a session for sign-in and for
   invitation acceptance) and `InvitationMailer`. They live under `application/`. They are tools that
   use cases call, not operations a client can request.
6. **Reads stay SQL** (ADR-025 §8). Query handlers call read models in `infrastructure/persistence/`.
   SQL that used to sit inside services (repayments, access grants, organizations, memberships,
   invitations) has moved there.
7. **Enforced.** Three new dependency-cruiser rules, plus a wider existing one:
   - `controllers-call-use-cases`: `presentation/` may not import `infrastructure/persistence/`,
     `domain/repositories/`, `@ark-prudent/database` or Prisma;
   - `use-cases-not-http`: `application/` may not import `presentation/` or Express;
   - `module-root-holds-only-the-module`: nothing may import a file at a module root other than
     `<module>.module.ts`;
   - `domain-is-pure` now also forbids `application/` and `presentation/`.

   These rules see direct imports only. A file under `application/` that re-exported persistence
   functions would let a controller reach them through it, so `application/` re-exports nothing from
   `infrastructure/`. Shared application helpers that run SQL (`reportView`, `loadValuer`,
   `MembershipService`) are for use cases; review, not the tool, keeps them out of controllers.

## Consequences

- To find an operation, open the folder with its name. A new operation is a new folder, and its
  dependencies are visible in one constructor.
- Some boilerplate: a command class and a handler for each operation, and longer controller
  constructors. This is accepted as the cost of readable operations that can each be tested with
  their collaborators replaced: `attach-evidence` and `record-repayment` have handler unit tests,
  and the rest are covered end to end.
- Behaviour did not change. Every route, status code, error code and audit entry is the same, and
  the SQL is the same except where a shared read now selects more columns than the old inline query
  used (resending an invitation reads the organization row; accepting one reads the preview with
  `SELECT *`), with the same results. The independent review found one value that had moved: when
  evidence is attached, the handler took its timestamp after the storage write rather than before
  it. That was fixed and is pinned by a unit test. The only additions are TypeScript types exported from `@ark-prudent/contracts`
  (`PortfolioExposure`, `BookExposure`, `Membership`) for the schemas that already existed.
- Not done in this session: the market value objects (`UnitPrice`, `FxConversion`) proposed when it
  was planned. The pricing already lives in the pure `market/domain/valuation.ts`, and wrapping it
  in classes would change no rule. It is left for when a rule needs one.

## Verification

- **No behaviour change.** The same test suites pass, with the same counts or higher: unit,
  integration and e2e. All 97 e2e tests go through the real HTTP API and database. The numbers are
  in the CHANGELOG for this session.
- **The rules fail when broken.** Each new rule was proven by injection: an import was added, the
  rule fired, and the import was removed. Nine cases were checked:
  - a controller importing a read model, a repository token, or `@ark-prudent/database` →
    `controllers-call-use-cases`;
  - a handler importing a guard, or Express → `use-cases-not-http`;
  - a domain file importing application code → `domain-is-pure`;
  - a module importing a root `stray.service.ts`, `stray.controller.ts` or `stray-read.ts` →
    `module-root-holds-only-the-module`.
