# ADR-025: Value objects, aggregates and repositories where the business rules live

**Status:** Accepted — built in S1/session-8 for transactions, repayments, invitations and membership; running in the assessment demo, not in production; amended by ADR-029 (§5 and §10)
**Date:** 2026-12-27 · **Session:** S1/session-8
**Supersedes / amends:** records a decision that S1/session-1 to S1/session-5 never made: the API was
built as services over SQL, and no ADR chose that. Builds on ADR-023 (organizations and record-level
access) and ADR-024 (money on the wire).

## Context

- The owner expected domain-driven development (value objects, aggregates). The code had services
  that held the business rules inline with SQL: `RepaymentsService.record` decided replay, conflict and
  over-repayment between two queries and an insert, and `TransactionsService.create` checked parties
  and dates around its inserts. The rules were correct and tested end to end, but they could only be
  tested through a database, and nothing kept the next rule from landing in a controller.
- The owner's other NestJS services use a recognisable tactical-DDD shape: a shared kernel of base
  classes (`ValueObject`, `Id`, `Entity`, `AggregateRoot` with a domain-event buffer, `DomainEvent`),
  a typed id per aggregate (`create()` mints a UUIDv7, `fromString()` validates, `fromPersistence()`
  trusts storage), aggregates with a private constructor, a named factory and `fromPersistence`, and a
  repository interface plus injection token in the domain layer with the ORM implementation in
  infrastructure. Following the same shape here means a reader who knows one knows the other.
- The deadline (27 December 2026) rules out anything that does not pay for itself this week.

## Options

| Option                                                     | Verdict                                                                                    |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Keep services over SQL                                     | Rejected: rules spread across services and SQL, testable only end to end                   |
| Full DDD with CQRS buses, domain events and event sourcing | Rejected: no requirement needs it; the outbox already carries integration events (ADR-008) |
| **Tactical DDD where the invariants are**                  | **Chosen**                                                                                 |

## Decision

1. **Shared kernel** in `apps/prudent-platform/src/domain/base/`: `ValueObject<T>` (deep-frozen,
   structural equality that handles `bigint` and `Date`), `Id` (UUID-validated unless read from
   storage), `Entity<TId>` (`id`, `createdAt`, `updatedAt`, `touch()`, identity equality),
   `AggregateRoot<TId>` (`addDomainEvent`, `pullDomainEvents`) and `DomainEvent<TId, TPayload>`
   (`aggregateId`, `payload`, `occurredOn`, `getEventName()`).
2. **Value objects.** `Money` (`src/domain/value-objects/money.vo.ts`): a `bigint` in the currency's
   smallest unit plus its currency; never negative; never above a Postgres `BIGINT`; refuses arithmetic
   across currencies. It keeps `bigint` deliberately; money is never a JS `number` here (ADR-024).
   Email normalisation stays in the contract schema (`EmailSchema`), where it already runs at the edge.
3. **Typed ids** per aggregate and entity: `TransactionId`, `RepaymentId`, `AccessGrantId`,
   `InvitationId`. New ids are UUIDv7 (time-ordered). A `TransactionId` cannot be passed where an
   `InvitationId` is expected.
4. **Aggregates** own their invariants and are the only way to change their state. Each module keeps
   them under `domain/model/`, with `domain/value-objects/`, `domain/events/` and
   `domain/repositories/` beside it:
   - `Transaction extends AggregateRoot<TransactionId>`: `open()` (active investee and investor,
     maturity not before start, positive capital, the investor's access created with it; raises
     `TransactionOpened`) and `recordRepayment()` (the same reference with the same amount and date is
     a replay; with anything different a conflict; never beyond the outstanding principal; raises
     `RepaymentRecorded`, never for a replay). `Repayment extends Entity<RepaymentId>` lives inside it,
     append-only. Outstanding principal is derived from the ledger, never stored.
   - `Invitation extends AggregateRoot<InvitationId>`: `issue()`, `resend()`, `revoke()` (raising
     `InvitationIssued`, `InvitationResent`, `InvitationRevoked`), role-fits-type, and expiry derived
     rather than stored. Acceptance stays a database function (ADR-018), because it must create a
     user and a membership and consume the invitation in one locked step.
   - Membership rules (`modules/organizations/domain/membership.ts`): whether a person may act, and
     `requirePrudentOperator`. These are policies over a row, not an aggregate.
5. **Domain events are the audit entries.** After a successful save, the service pulls the aggregate's
   events and records each in the audit trail under `getEventName()` with its payload, in the same
   database transaction. The event names and payload keys are the audit events that existed before
   (`transaction.created`, `repayment.recorded`, `invitation.created`/`resent`/`revoked`). Two values
   are now canonical, recording what was stored rather than what was typed: amounts drop leading zeros
   (`"0100"` is recorded as `"100"`), and invitation ids are the database's lowercase form even when
   the route was called with an uppercase UUID. Events are not published on a bus; integration events
   still go through the outbox (ADR-008).
6. **Repositories.** An interface and a `Symbol` token in `domain/repositories/`
   (`ITransactionRepository`/`TRANSACTION_REPOSITORY`, `IInvitationRepository`/`INVITATION_REPOSITORY`);
   the Prisma implementation in `infrastructure/`, bound in the module with
   `{ provide: TOKEN, useClass: Prisma… }`. Every method takes the caller's transaction (`Tx`), so the
   change, its audit entry and any outbox event commit together. `find…ForUpdate` takes the row lock;
   `saveInTransaction` writes only what changed (for a transaction, the new repayments).
7. **The database stays the backstop.** Every invariant an aggregate enforces is also a CHECK, a
   foreign key or a trigger. The aggregate gives the good error message; the database guarantees the
   rule for every writer, including one that bypasses the aggregate.
8. **Reads stay as queries.** Lists, exposure and the book are read models built in SQL with the
   record-level predicate (ADR-023). Loading aggregates to display them would cost more and protect
   nothing.
9. **Errors.** Domain code throws the catalogue error (`ApiException`): a plain `Error` with a code
   from `@ark-prudent/contracts`, with no HTTP or framework dependency.
10. **Enforced, not just written.** Two dependency-cruiser rules fail CI:
    - `domain-is-pure`: code under `src/domain/` or `modules/*/domain/` may not import Nest, Prisma,
      Better Auth, `pg`, config, any `infrastructure/` (except `ApiException`), or a module's
      services;
    - `domain-types-only-from-database`: it may import `@ark-prudent/database` only as a type, so a
      repository interface can name `Tx`.

## Consequences

- The rules for money are unit-tested with no database. Base classes have 4 tests, `Money` 5, the
  `Transaction` aggregate 11 and `Invitation` 6; they run in milliseconds. The e2e and integration
  suites still prove the same rules against the real database and concurrency.
- A new business rule has an obvious home. One placed in a service where an aggregate exists is a
  review finding.
- New ids are UUIDv7. Rows created before this session keep their v4 ids; both are valid UUIDs, and
  no ordering anywhere depends on the id.
- Not converted, by design: exposure arithmetic (`exposure.ts`) is read-side and stays pure `bigint`
  functions. Access grants have no lifecycle operation yet (ending one is a database-guarded `UPDATE`
  with no route), so they become an aggregate when that route is built.
- The services' load-then-save paths rely on the row lock taken by `find…ForUpdate`. A repository
  method that loads without it must not be used to change state.

## Verification

- ✓ `base.spec.ts`: value equality with `bigint` and dates; frozen props; ids validated from outside,
  trusted from storage, and two id types never equal; entity identity; events handed over once.
- ✓ `money.vo.spec.ts`: exact arithmetic past 2^53, never negative, never above `BIGINT`, no mixed
  currencies, digit strings only, immutable.
- ✓ `transaction.aggregate.spec.ts`: opening refuses wrong-type, suspended or missing parties naming
  the field, maturity before start and zero capital; it raises `TransactionOpened` with the audit
  payload; the snapshot round-trips; a repayment reduces the outstanding principal and raises
  `RepaymentRecorded`; replay by reference (also of one recorded before loading) raises nothing;
  conflict on a changed amount or date; over-repayment refused with `meta.outstandingPrincipal`;
  exactly the rest is accepted.
- ✓ `invitation.aggregate.spec.ts`: one event per change with the audit payloads, none for a refused
  change.
- ✓ Shown failing in S1/session-8 by injection: removing the over-repayment check; removing the
  replay branch; reporting the pre-repayment outstanding principal in the event; dropping the revoke
  event; importing the Prisma repository or a runtime `@ark-prudent/database` function into the
  aggregate.
- ✓ The existing e2e and integration suites pass unchanged.
- ✓ Reviewed independently in S1/session-9. It found no change to money, locking, an error code, a
  response field or an event name, and three small changes that this ADR had wrongly called
  "unchanged", now recorded above and below. `domainEvents` now returns a copy of the buffer.

## Behaviour that changed

- **Audit values are canonical** (Decision 5). This is pinned by a test that fails if the event records
  the typed string.
- **Authorization before validation when opening a transaction.** The maturity-before-start check used
  to run before the membership check. It now runs inside `Transaction.open`, after `asMember` and
  `requirePrudentOperator`. A caller whose token says Prudent operator but whose live membership does
  not now gets the membership or `forbidden` error instead of `validation_failed`. Someone who may not
  act learns nothing about their input; for permitted callers the order is unchanged.
