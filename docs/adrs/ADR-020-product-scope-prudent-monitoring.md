# ADR-020: Product scope is Prudent Monitoring, as defined by the Ark assessment

**Status:** Accepted — resolved in S1/session-4
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Context:** Earlier material framed the repository as a general governance platform. That conflicted with the confirmed portal names (`investor-portal`, `investee-portal`) and with the assessment.
- **Decision:** The product is **Prudent Monitoring: transaction monitoring and portfolio intelligence**, exactly as specified in [the Ark assessment](../product/ark-assessment.md). That document is the authority for scope and acceptance criteria.
  - Three user types, each with a dedicated portal: Prudent staff, investors, investees.
  - Investees own the transaction records. Prudent collects, verifies and publishes them. Investors have contractually mandated access to the records of the transactions they finance.
- **Consequences:**
  - Components that existed only for the earlier framing were removed in S1/session-4 (see ADR-012).
  - The engineering foundation (monorepo, auth, data isolation, audit trail, outbox, worker, tests) is kept, because the assessment needs it.
