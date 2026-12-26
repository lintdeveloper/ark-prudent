# ADR-040: Dependency advisories gate CI, and every build has an SBOM per app

**Status:** Accepted — built in S1/session-37 (ARK-42); container image scanning added in S1/session-39
**Date:** 2026-12-26 · **Session:** S1/session-37
**Supersedes / amends:** —

## Context

Nothing checked the dependency tree for known vulnerabilities, and nothing recorded what each
deployable contains. The first scan found two **high** advisories in production dependencies,
both reached through the Prisma CLI that better-auth's Prisma adapter pulls in:

| Advisory                            | Package  | Found  | Fixed in |
| ----------------------------------- | -------- | ------ | -------- |
| GHSA-7589-6fvf-x4pw (ReDoS)         | `effect` | 3.20.0 | 3.22.1   |
| GHSA-f763-mv98-7rv9 (SQL injection) | `mysql2` | 3.24.4 | 3.24.7   |

We run PostgreSQL, so the `mysql2` path is not reachable in our use. It still ships, and a
policy that excuses "not reachable" needs a human to decide that each time; a version floor
does not.

## Decision

1. **`pnpm deps:audit` is a gate** (`scripts/check-dependencies.mjs`). It runs `pnpm audit --json`
   over the whole lockfile and **fails on any high or critical advisory**, in production and
   development dependencies alike, since build and test tooling runs in CI with the repository's
   credentials. Moderate and low advisories are printed, not failed.
2. **Exceptions are explicit, keyed and temporary.** `security/audit-allowlist.json` accepts an
   advisory only by GHSA id, with a reason and an expiry date. An expired entry fails, an
   incomplete entry fails, and an entry matching no current advisory fails, so the list can only
   shrink. It starts empty.
3. **A scan that did not run is a failure** (exit 2), never a pass: no output, no JSON, an
   `error` object instead of `advisories` (what pnpm returns when the registry is unreachable), or
   no answer within three minutes (pnpm otherwise retries an unreachable registry for several).
   Each case was run against a stub `pnpm`.
4. **Transitive fixes are version floors** in `pnpm-workspace.yaml` `overrides`, scoped by
   selector (`'effect@<3.22.1': ^3.22.6`), so they raise only the vulnerable range and stop
   applying once the parent's own range reaches the fix. Both advisories above are fixed this way.
5. **An SBOM per app, per build** (`pnpm sbom:build`, `scripts/sbom.mjs`). This is pnpm's own
   `pnpm sbom --prod` in CycloneDX 1.7, over the app **and the workspace packages it depends on**
   (`--filter <app>...`): the app alone stops at every `workspace:` link, which first left
   `@prisma/client` and `pg` out of the worker's SBOM. The app itself is the described component,
   with the commit it was built from, and the graph's root edge is moved to it. Each SBOM is then
   **checked**: every third-party dependency the app ships, directly or through a workspace
   package, must be listed, and every edge of the dependency graph must resolve. An incomplete
   SBOM fails the run instead of being archived.
6. **CI**, in a separate `supply-chain.yml` workflow, runs both on every PR (no branch filter, as
   in `ci.yml`), on pushes to `main` and `develop`, **weekly**, and on demand. The weekly run
   exists because an advisory published against an unchanged lockfile changes nothing in the
   repository. The SBOMs are uploaded as a build artifact kept for 90 days.

## Alternatives considered

- **GitHub's dependency-review action, or Dependabot alerts.** On a private repository these
  need GitHub Advanced Security or produce alerts outside the review path. `pnpm audit` uses the
  same GitHub advisory database and runs the same way on a laptop as in CI.
- **OSV-Scanner or Trivy for dependencies.** These are good, broader scanners, but they add a binary and a second
  advisory source to reconcile. They are worth adding with container scanning, which stays open.
- **`@cyclonedx/cdxgen`.** This would be a new dependency to do what pnpm 11 now does natively from the lockfile.

## Consequences

- A newly published high advisory turns the weekly run red, even when nobody has touched the code.
  The fix is an upgrade, an override, or a dated allowlist entry with a reason.
- Container image scanning was added in S1/session-39: CI builds each of the five images and scans it
  with Trivy (its own digest-pinned image), failing on a HIGH or CRITICAL advisory that has a fix, on
  every pull request and in the weekly run. The first scan found 56 such advisories in every image, none
  from our code: 27 in Debian packages of the pinned base image, cleared by moving the pin to the current
  `node:24-bookworm-slim` digest (Node 24.24.0); and 29 in the npm, corepack and yarn that the Node image
  bundles, which the runtime never runs and the runtime stage now deletes. Unfixed advisories are not
  failed on, because nothing can be done about them until a fix ships.
- The root script is `sbom:build`, not `sbom`: `pnpm sbom` is pnpm's built-in command and shadows
  a root script of that name, silently, which is how the first attempt failed.
