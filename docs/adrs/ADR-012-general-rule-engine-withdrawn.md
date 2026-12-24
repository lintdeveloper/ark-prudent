# ADR-012: General-purpose rule engine (withdrawn)

**Status:** Withdrawn — out of scope, removed in S1/session-4
**Date:** 2026-12-24 · **Session:** S1/session-1

Read as history only; do not implement from it.

- **What it was:** a pluggable rule-engine interface with a deny-everything placeholder, built for a product framing that the Ark assessment does not describe.
- **Why withdrawn:** the assessment's automated risk identification uses fixed, configurable conditions, for example "flag a procurement shortfall above a 10% threshold". Those are plain domain code with unit tests, not a rule engine.
- **What was removed:** the interface, its placeholder and its tests (S1/session-4). No rule engine is planned.
