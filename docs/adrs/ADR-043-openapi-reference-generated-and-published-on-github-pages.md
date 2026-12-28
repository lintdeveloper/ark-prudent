# ADR-043: The OpenAPI reference is generated from the code and published as a static page

**Status:** Accepted — built in S1/session-52; published on GitHub Pages, not served by the API in production
**Date:** 2026-12-28 · **Session:** S1/session-52
**Supersedes / amends:** amends ADR-014 (where the OpenAPI document comes from and where it is read)

## Context

- ADR-014 left the contract style open and put a code-first OpenAPI document at `/docs` meanwhile, behind `OPENAPI_ENABLED`. The configuration refuses that flag when `APP_ENV=production` (`apps/prudent-platform/src/config/config.ts`), and the assessment demo runs with production settings, so the demo has no API reference at all.
- That document was also thin: no controller carries an `@nestjs/swagger` operation, body or response decorator. Each route validates its input with `parseInput(<contract schema>, body)` from `@ark-prudent/contracts`, which `@nestjs/swagger` cannot see, so `/docs` listed paths with empty request and response bodies.
- The information a reference needs already exists in three places: the controllers (path, method, status, roles, which contract schema is parsed), the Zod contracts (every request and response shape), and `docs/api/api-overview.md` (each route's purpose, response type and error codes, written for people).
- Opening `/docs` in production to show the reference would reverse a deliberate setting, to publish what is a static document.

## Decision

1. `tools/openapi` (`@ark-prudent/openapi`) generates an OpenAPI 3.1 document, `docs/api/openapi.json`, without starting the API or a database. It reads the controllers' decorators and `parseInput` calls with the TypeScript compiler API, converts the contracts with `z.toJSONSchema`, and takes purpose, response types and error codes from the Resources table of `api-overview.md`. Error descriptions come from `ERROR_CATALOGUE`.
2. Generation fails on any disagreement: a route with no row in the overview, a row no controller declares, a response type or request schema the contracts do not export, an error code not in the catalogue, a repeated operation id, or an API section without a description.
3. `docs/api/openapi.json` is committed. `pnpm openapi:check` fails CI when it is stale.
4. A workflow (`.github/workflows/api-reference.yml`) builds a static Swagger UI page over it and publishes it to GitHub Pages on every change to `develop` that touches its sources. Swagger UI comes from the locked `swagger-ui-dist` package, so the page loads nothing from a third party, and it sets a restrictive Content-Security-Policy.
5. "Try it out" is off. The demo API does not send `Access-Control-Allow-Origin`, so a browser on another site cannot call it, and the page should not offer a button that always fails.
6. The API's own `/docs` stays as it was: opt-in, and refused in production.

## Alternatives

- **Turn on `/docs` on the demo.** Rejected: it means relaxing a production setting, and the result would still have empty bodies.
- **Annotate every route with `@nestjs/swagger` decorators.** Rejected: 80 routes of hand-written duplication of the contracts, which drifts unless something checks it, and the generator is that check.
- **Write `openapi.json` by hand.** Rejected: nothing would keep it true.
- **Contract-first (ADR-014's open question).** Not decided here. This generator reads the contracts the API already enforces, so it moves towards contract-first without deciding it.

## Consequences

- The reference describes what the code enforces: request schemas are the ones each route parses with, and responses are the contracts the portals and tests already use.
- `api-overview.md` becomes load-bearing. Adding a route without documenting it, or documenting one that does not exist, now fails CI.
- **Deliberately not built:** "Try it out" (it would need CORS on the API for another origin); per-route response examples beyond the shared field shapes (dates, money, volumes, ids); a description of response headers other than `Idempotent-Replayed`.

## Verification

- `tools/openapi/src/openapi.spec.ts`: one test per kind of disagreement, each shown to fail when its check is removed, plus a test that the repository itself generates with no problems.
- `pnpm openapi:check` in the CI quality job.
- `@redocly/cli lint` reported the document valid (S1/session-52).
