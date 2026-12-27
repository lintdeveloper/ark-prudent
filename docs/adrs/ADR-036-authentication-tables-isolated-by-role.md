# ADR-036: The authentication tables are isolated by role, and only active people get sessions or reset links

**Status:** Accepted — built in S1/session-21 and merged to develop (PR #18); running in the assessment demo, not in production
**Date:** 2026-12-25 · **Session:** S1/session-21
**Supersedes / amends:** amends ADR-013 (§4 sessions, §9 rate limits and password reset: who may
hold a session, how reset requests are limited and processed); amends ADR-007 (a third runtime role)
and ADR-023 (`organizations.record_read` and `audit_events.audit_read` no longer treat a missing
organization scope as the whole tenant).

## Context

Session 20's verification (`docs/security/security-foundation.md`) left these confirmed weaknesses:

1. **Authentication tables readable by the API role.** Better Auth looks a person up by email
   (sign-in), by token (session, reset) and by id, all before any tenant is known, so
   `auth_user`, `auth_account`, `auth_session` and `auth_verification` cannot carry tenant RLS. The
   API role `prudent_app` held SELECT/INSERT/UPDATE/DELETE on all four. One injectable query anywhere
   in the API could have read every tenant's password hashes and live session tokens.
2. **Fail-open organization policies.** `organizations.record_read` (migration 20270101110000) and
   `audit_events.audit_read` (20270103090000, 20270105090000) began with
   `prudent_current_org() IS NULL OR …`, so a transaction scoped to a tenant but no organization saw
   every organization and the whole audit trail.
3. **Inactive people.** A suspended or ended person could still sign in (the session reached only
   sign-out) and was still sent reset links. Suspending or archiving an organization did not end its
   members' sessions.
4. **Reset enumeration by timing.** Better Auth does different work for known and unknown emails
   (a token INSERT and a mail hand-off against a dummy lookup), and the request awaited it.
5. **Reset throttling as a denial of service.** Three requests from anyone, for an email, blocked that
   person's resets for an hour.

## Decision

**A third runtime role, `prudent_auth`, owns all access to the authentication tables.**

- Better Auth's own pg pool connects as `prudent_auth` (`AUTH_DATABASE_URL`). It is the only role
  with any privilege on the four tables (SELECT, INSERT, UPDATE, DELETE), and it has none on any
  business table. `prudent_app` and `prudent_worker` have no privilege on the auth tables at all.
- The API refuses to start if `AUTH_DATABASE_URL` and `DATABASE_URL` sign in as the same role.
- What the rest of the API legitimately needs from those tables is a SECURITY DEFINER function, each:
  - owned by the schema owner;
  - with `search_path = public, pg_temp`;
  - with EXECUTE revoked from PUBLIC and granted to one role;
  - validating its input;
  - bound to the tenant the transaction has set (`app.tenant_id`; see the residual risk below);
  - returning a boolean, a count or a status word, never a row.

  | Function                                     | Caller         | Purpose                                                                                                                                                                                       |
  | -------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `prudent_login_exists_in_tenant(email)`      | `prudent_app`  | Invitations: is this email already a login **in this tenant**. Prudent organization scope required                                                                                            |
  | `prudent_create_invited_login(hash, id, pw)` | `prudent_app`  | Accepting an invitation: create the login for the invitation accepted **in this transaction** (`accepted_at = now()`). Name and email come from the invitation; `pw` must be an Argon2id hash |
  | `prudent_revoke_user_sessions(user)`         | `prudent_app`  | Lifecycle: end a person's sessions and unused reset links. Prudent scope, this tenant                                                                                                         |
  | `prudent_revoke_organization_sessions(org)`  | `prudent_app`  | The same for every member of a suspended or archived organization                                                                                                                             |
  | `prudent_login_eligible(login)`              | `prudent_auth` | Is the person, their membership (in force today) and their organization active                                                                                                                |

**No session and no reset link for an inactive person, decided where Better Auth writes them.**

- Better Auth's `session.create.before` and `verification.create.before` database hooks veto the
  insert unless `prudent_login_eligible` is true (`AuthAccessPolicy`).
- Every path that creates a session or a token passes through them: sign-in, and the sign-in after
  accepting an invitation.
- A refused sign-in is the same `401 invalid_credentials` as a wrong password. A refused reset is
  the same `200` as for an unknown email, with no token and no email.
- Suspending or ending a membership, and suspending or archiving an organization, end the affected
  sessions and unused reset links in the same transaction.
- A completed reset retires every other outstanding link for that login.
- Recovery changes only the password. It never touches membership state, so it cannot reactivate
  anyone.

**One path for every reset request.**

- The request handler awaits only the caller's two rate-limit counters (per IP, and per email per
  caller), which are the same rows' worth of work for any email. It then hands the email to
  `PasswordResetDispatcher` and answers.
- The lookup, the eligibility check, the token and the email all happen after the answer.
- The dispatcher is bounded: 2 jobs at once, at most 500 waiting. Past that, requests are dropped
  and logged, so a flood cannot grow memory or exhaust the auth pool.
- A per-IP limit counts an IPv6 /64, so one /48 holds 65,536 allowances, enough to fill the queue
  and drop other people's requests. Reset requests therefore also count per /48. A flood from many
  IPv4 addresses can still fill it; that is for an edge or WAF rate limit, and a dropped request
  is logged (`password reset dropped: queue full`).

**Reset limits that a stranger cannot spend on the owner's behalf.**

| Limit                   | Key                                       | Rule                         | Over it                                       |
| ----------------------- | ----------------------------------------- | ---------------------------- | --------------------------------------------- |
| Per client IP           | `reset:ip:<ip>`                           | `AUTH_RATE_LIMIT_PER_IP`/min | 429 + `Retry-After`                           |
| Per IPv6 site (/48)     | `reset:site:<prefix>::/48`                | 120/min                      | 429 + `Retry-After`                           |
| Per email per caller    | `reset:email-caller:<sha256(email)>:<ip>` | 3 per hour                   | 429 + `Retry-After`, **for that caller only** |
| Reset links per account | `reset:account:<login id>`                | 3 per hour                   | dropped silently (the caller was answered)    |

The per-account window equals the link lifetime (one hour), and a unit test holds them equal. So
whenever a link is withheld, the owner already holds three links issued within the last hour, each
still valid. An attacker sending resets from many addresses fills the owner's inbox with working
links; that is bounded at three an hour and denies them nothing.

**Organization policies fail closed.** Both policies drop the `prudent_current_org() IS NULL`
clause (migration `20270108100000`). The flows that relied on it now carry their scope:

- The membership lookup reads the person and membership, narrows the transaction to that
  membership's organization, then reads the organization (admitted as `id = prudent_current_org()`).
- The reset mailer reads the organization type from the membership.
- Audit verification runs as the Prudent administrator's organization.
- The unused tenant-only `AuditTrailService.verify` is removed.

**Expired rate-limit buckets are swept.**

- `prudent_sweep_rate_limit_buckets(limit)` is executable by `prudent_worker` only. It deletes at
  most `limit` (1..5000) buckets whose window started more than 24 hours ago, chosen through an
  index on `window_start`, with `FOR UPDATE SKIP LOCKED`, re-checking the age in the outer DELETE.
- The batch is chosen once, in a `MATERIALIZED` CTE (migration `20270108120000`). The first body
  (`20270108110000`) chose it in `key IN (SELECT … LIMIT n …)`. In one test run the planner
  re-scanned that subquery per row, and `sweep(2)` removed 5. A `WITH` query runs once per
  statement, so the bound no longer depends on the plan.
- The worker runs it every 10 minutes, at most 10 batches of 1,000 per run, and logs what it removed.
- Every window in use is at most one hour; a unit test holds them below the 24-hour retention.

## Alternatives

- **Definer functions for every Better Auth operation** (no separate role). Better Auth's Kysely
  adapter issues its own SQL for some 20 operations. Replacing the adapter would mean replacing the
  authentication architecture, which this session's brief rules out. The adapter would also still
  need a role that can read the tables.
- **RLS on the auth tables.** There is no tenant to key on when a person signs in by email. A policy
  keyed on "the email being looked up" cannot be expressed safely.
- **Rejecting inactive people in our sign-in handler** after Better Auth returns. The session row
  would already exist, and the invitation flow's sign-in would need the same check. The hook covers
  both, before the row is written.
- **Awaiting the reset work and padding the response time.** A sleep is not a control: the spread of
  the real work is larger than any fixed pad, and it adds latency for everyone.
- **A higher per-email limit with no caller dimension.** This only raises the number of strangers
  needed to lock an owner out. Keying the 429 by caller, and capping links silently per account,
  removes the lockout altogether.

## Consequences

- **Deployment:** a third database login, `prudent_auth`, with its own secret (`AUTH_DATABASE_URL`).
  It must exist before the new API starts. See `infrastructure/docker/postgres/init-roles.sh`
  locally and ADR-037 when deployed.
- **Contracts:** no request or response shape changed.
  - A suspended person's sign-in is now `401 invalid_credentials` (previously 200, then `403` on
    every request).
  - A per-email reset 429 is now per caller.
  - A request that previously returned 200 and sent a link to an inactive person now returns 200 and
    sends nothing.
- **Residual risk: what a compromised API query can still do** (S1/session-21 review). Tenant and
  organization scope are transaction settings the caller sets itself (ADR-007). Arbitrary SQL
  running as `prudent_app` can therefore set any tenant and Prudent scope. Through the flows the
  API legitimately owns, it can:
  - forge an accepted invitation and call `prudent_create_invited_login`, creating a **new** login
    (exactly what an administrator's invitation does);
  - revoke sessions in any tenant;
  - ask whether an email has a login in any tenant.

  It cannot:
  - read a password hash, session token or reset token;
  - change an existing password;
  - attach to an existing login (an existing email answers `exists`).

  The secrets of existing identities are protected; minting new ones is not. Closing that needs
  scope that the API cannot set for itself, such as a per-request signed context or a role per
  operation. That would change ADR-007's model and is out of this session's scope. **Owner:** the
  technical lead. **Review:** before the first production tenant, or with any change to ADR-007.

- **Deliberately not built:**
  - **Sign-in timing parity for an inactive person with the correct password.** Their response
    includes one extra indexed query against the Argon2 verification (tens of milliseconds); see
    Verification.
  - **A reset link held by a person suspended by direct database edit.** The link is not retired:
    revocation runs on the API's lifecycle routes. A reset from such a link changes the password and
    still yields no session.

## Verification

- `tests/integration/src/auth-isolation.int.spec.ts` covers:
  - every auth table refused to `prudent_app` (in and out of a tenant transaction, by join too) and
    to `prudent_worker`;
  - `prudent_auth` refused every business table;
  - each definer function's tenant binding, scope requirement and input validation;
  - eligibility in every reachable state;
  - fail-closed organization and audit reads;
  - the sweep's bound, skip-locked and refresh behaviour, and the CTE shape that makes the bound
    independent of the plan (the re-scanning plan could not be forced on demand, so a behavioural
    test alone could pass on a broken body).
- `tests/integration/src/security-catalog.int.spec.ts` pins:
  - the exact privileges on the auth tables (prudent_auth alone, and nothing else for it), including
    column grants;
  - the exact runtime roles that may execute each SECURITY DEFINER function (a new function must be
    listed);
  - DELETE only where intended;
  - no policy with `prudent_current_org() IS NULL`.
- `tests/e2e/src/account-lifecycle.e2e.spec.ts`, through the built API and worker:
  - suspended membership, ended membership, suspended organization and archived organization: the
    held token dies, sign-in matches a wrong password, a reset creates no link and sends no email;
  - a link issued before suspension is refused afterwards, and reactivation restores sign-in;
  - one caller is limited to three and gets 429 + `Retry-After` while the owner is not;
  - ten callers produce exactly three links and three emails, one of which works, and a completed
    reset retires the rest;
  - a new link is issued after the window;
  - the per-IP limit stops many addresses from one caller.
- `apps/prudent-platform/src/modules/identity/infrastructure/password-reset.spec.ts` covers:
  - the handler answers without awaiting the reset work (Better Auth's call never resolves in the
    test);
  - the limiter keys;
  - the dispatcher's concurrency high-water mark and queue bound;
  - the policy's cap and input guard;
  - windows against retention, and link window against link lifetime.
- **What these tests do not prove.** Response-time indistinguishability is argued from the code
  path, not measured. Sign-in already hashes for unknown emails (Better Auth `sign-in.mjs`), and
  reset awaits identical work for every email. A statistical timing test would be flaky in CI and is
  not included; a timing comparison against the deployed environment is listed in ADR-037's
  acceptance tests.
