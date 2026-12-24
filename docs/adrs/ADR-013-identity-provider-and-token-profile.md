# ADR-013: Identity provider and token profile

**Status:** Requires approval — verifier built in S1/session-1, plus an interim development-only token issuer
**Date:** 2026-12-24 · **Session:** S1/session-1

- **In place:**
  - JOSE verification, asymmetric algorithms only (EdDSA/ES256 by default).
  - Issuer and audience enforced; the tenant comes from the `tenant_id` claim; RFC 8693 `act` maps to the acting agent.
  - With no identity provider configured (allowed in development and test only), every protected route answers 401. Configuration **refuses to boot** without one in staging or production.
- **Open:** which identity provider (Entra, Okta, Auth0, Keycloak, …), the claim names, and whether a server-side delegation store is added in milestone 1.
- **Interim (implemented):** a development token issuer (`POST /dev/auth/token`, `DEV_AUTH_ENABLED`) so the authenticated paths can be exercised now. It is development/test only, refused next to a real provider, and keeps its key in memory per process. **It is not a login for deployed environments** and does not satisfy the take-home's requirement for credentials for three roles; that needs this decision plus ADR-018.
