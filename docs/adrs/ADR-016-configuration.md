# ADR-016: Configuration

**Status:** Proposed — built in S1/session-1, awaiting owner acceptance
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:**
  - Per-app env files and zod schemas.
  - `APP_ENV` is **required, with no default**. Developer-only behaviour uses an allowlist (`development`/`test`).
  - Errors name the key, **never the value**, which is proven by unit and e2e tests.
  - Unsafe combinations are refused at boot: production without an identity provider, and OpenAPI enabled in production.
