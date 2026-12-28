# ADR-014: API contract style

**Status:** Requires approval — code-first OpenAPI in place meanwhile; amended by ADR-043
**Date:** 2026-12-24 · **Session:** S1/session-1

- **In place:** code-first OpenAPI at `/docs/openapi.json`, disabled in production by configuration.
- **Amended by ADR-043:** the reference that is read is now generated from the controllers, the contracts and `docs/api/api-overview.md`, committed as `docs/api/openapi.json` and published on GitHub Pages. The contract-style decision itself is still open.
- **Recommendation:** decide before the first partner-facing endpoint. Contract-first if SDKs are planned (contradiction C4).
