# ADR-016: Configuration

**Status:** Accepted — built in S1/session-1; amended by ADR-037
**Amended by ADR-037:** staging and production refuse insecure transport at boot (database TLS `verify-full`, S3 evidence, https CORS and S3, TLS SMTP), and the server must report each database connection as TLS 1.2+.
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Decision:**
  - Per-app env files and zod schemas.
  - `APP_ENV` is **required, with no default**. Developer-only behaviour uses an allowlist (`development`/`test`).
  - Errors name the key, **never the value**, which is proven by unit and e2e tests.
  - Unsafe combinations are refused at boot: production without an identity provider, and OpenAPI enabled in production.
