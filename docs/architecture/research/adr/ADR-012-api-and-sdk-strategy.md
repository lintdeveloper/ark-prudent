# ADR-012: API and SDK strategy

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
PEPs live in customer code across languages. AuthZEN 1.0 is a Final OpenID specification for the PEP→PDP call [V].

## Options considered
(a) A proprietary API only. (b) **An AuthZEN 1.0-compatible evaluation endpoint plus a native API that adds decision tokens, executions and approvals; contract-first OpenAPI 3.1 with generated SDKs.**

## Decision (recommended)
Option (b).
- AuthZEN `decision` is `true` only for permit and restrict, so plain AuthZEN PEPs stay safe.
- Prudent fields go in `context.prudent`.
- Problem details (RFC 9457) with stable codes; a gate proves each documented code is producible.
- URL major versioning; additive changes; webhook `schemaVersion`.
- SDK order: TypeScript, then Python.

## Trade-offs
Interoperability with AuthZEN-speaking gateways at little cost. Contract-first needs discipline: generated code is diff-gated.

## Risks
AuthZEN extensions may diverge from future profiles. Keep the Prudent extension namespaced.

## Conditions for reconsideration
An AuthZEN profile for agent delegation is published. Align with it.
