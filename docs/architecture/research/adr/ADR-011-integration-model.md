# ADR-011: Integration model

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
SaaS platforms must enforce decisions without rebuilding their architecture, and the gateway market already offers PEPs [V].

## Options considered
(a) Prudent-owned gateway only. (b) SDKs only. (c) **A common adapter contract implemented by SDK guards (E2), gateway adapters (E1), broker adapters (E3) and framework hooks (E0), with a conformance suite.**

## Decision (recommended)
Option (c).
- The adapter contract has four parts: canonicalise, onDecision, report, and a declared level.
- Order of build: TS SDK (P3), one E3 broker and Envoy ext_authz (P5), Python SDK (P5), MCP gateway (later, after a prototype).
- Outbound delivery uses Standard Webhooks with SSRF pinning.
- No token passthrough anywhere.

## Trade-offs
Gateways become distribution. Several language implementations of canonicalisation are needed.

## Risks
Adapter sprawl. A new adapter needs a pilot customer and must pass the conformance suite.

## Conditions for reconsideration
A dominant PEP standard emerges (e.g. ACS v1 or an AuthZEN profile for agents). Implement it as one adapter.
