# ADR-015: TypeScript 6.0 (not 7)

**Status:** Proposed — applied in S1/session-1, awaiting owner acceptance
**Date:** 2026-12-24 · **Session:** S1/session-1

- **Evidence [E]:**
  - typescript-eslint 8.77 declares `typescript >=4.8.4 <6.1.0`.
  - The Nest CLI 12.1 depends on `~6.0.2`.
  - TypeScript 6 changed defaults (for example `types` is empty by default), so every preset sets `types` explicitly.
