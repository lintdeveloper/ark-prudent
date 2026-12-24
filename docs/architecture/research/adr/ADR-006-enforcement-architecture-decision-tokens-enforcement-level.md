# ADR-006: Enforcement architecture: decision tokens, enforcement levels and fail-closed PEPs

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
A decision only matters where it is enforced. A control enforced in one code path is bypassed by every other path until it is enforced at the effect boundary [R]. MCP stdio servers bypass network PEPs [V].

## Options considered
(a) Gateway-only enforcement. (b) In-agent hooks. (c) **Layered enforcement levels E0–E3 with signed, single-use, digest-bound decision tokens and mandatory execution reports.**

## Decision (recommended)
Option (c).
- Every decision records the enforcement level.
- Policy can require a minimum level per action class.
- On permit or restrict, PEPs receive an EdDSA-signed token, verifiable offline, single-use, with TTL ≤ 60 s, bound to the action digest and carrying obligations.
- PEPs fail closed on timeout, error, unknown outcome or unknown obligation. `fail_open` is allowed only for low-risk classes and is itself evidenced.
- The SDK guard wraps the effectful function.

## Trade-offs
Honest about strength; enforcement works in customers' existing code with one wrapper. The cost is that PEPs must implement canonicalisation identically across languages, enforced by golden vectors and a conformance suite.

## Risks
Canonicalisation drift between SDKs; PEPs that report falsely (mitigated by outcome verification at E2/E3).

## Conditions for reconsideration
A standard decision-token format emerges, for example within AuthZEN. Adopt it.
