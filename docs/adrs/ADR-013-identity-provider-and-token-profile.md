# ADR-013: Identity provider and token profile

**Status:** Requires approval — verifier built in S1/session-1, plus an interim development-only token issuer; amended by ADR-023
**Date:** 2026-12-24 · **Session:** S1/session-1

- **In place:**
  - JOSE verification, asymmetric algorithms only (EdDSA/ES256 by default).
  - Issuer and audience enforced; the tenant comes from the `tenant_id` claim; actor kinds are `user` and `service` only.
  - With no identity provider configured (allowed in development and test only), every protected route answers 401. Configuration **refuses to boot** without one in staging or production.
- **Open:** which identity provider (Clerk, Auth0, Keycloak, …) and the claim names. The test-credential requirement (all three user types, plus two separate investor accounts) shapes the choice.
- **Interim (implemented):** a development token issuer (`POST /dev/auth/token`, `DEV_AUTH_ENABLED`) so the authenticated paths can be exercised now. It is development/test only, refused next to a real provider, and keeps its key in memory per process. **It is not a login for deployed environments** and does not satisfy the take-home's requirement for credentials for three roles; that needs this decision plus ADR-018.
- **Amended by ADR-023:** the token identifies the user (`sub`) and the tenant only. The organization and the effective role come from the user's active membership in the database; a token role that does not match the membership role is refused. Whatever provider is chosen, an organization claim must never be trusted on its own.
