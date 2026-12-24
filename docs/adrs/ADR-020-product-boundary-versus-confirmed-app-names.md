# ADR-020: Product boundary versus confirmed app names

**Status:** Requires approval — product decision (contradiction C6)
**Date:** 2026-12-24 · **Session:** S1/session-1

- **The conflict:** The confirmed portals and the role vocabulary (`investor`, `investee`) are specific to one industry. The research positions Prudent as industry-agnostic, with financial payouts as the first validation scenario.
- **What was done:** Nothing in the backend domain modules depends on investor or investee concepts. The words exist only in portal names and the `ROLES` list in `@ark-prudent/auth`.
- **Options:**
  - (a) These portals belong to the first customer scenario and stay, with the platform kept agnostic.
  - (b) Rename them to generic roles (for example `principal-portal` and `counterparty-portal`).
  - (c) Prudent is an investment-monitoring product, and the research positioning should be revised.
- **This is a product decision, not an engineering one.**
