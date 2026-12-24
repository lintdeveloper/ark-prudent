# ADR-005: Policy engine: Cedar in-process behind a PolicyEngine port, with a tier combiner

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Prudent needs typed attribute-based policy over amounts, time and environment; five outcomes; tenant-authored safety; formal analysis of changes; and low in-process latency from Node. The options and evidence are in `research/notes/technology.md`.

## Options considered
(a) OPA/Rego (native JSON outcomes, mature decision logs, but the Node Wasm package is stale and there is no formal analysis). (b) **Cedar** (typed, analysable, current Node Wasm, no obligations). (c) Cerbos (CEL outputs, a sidecar, single-vendor). (d) OpenFGA/SpiceDB (relationship-based, weak for limits). (e) A proprietary engine.

## Decision (recommended)
Cedar 4.x via `@cedar-policy/cedar-wasm`, behind a `PolicyEngine` port.
- Prudent tiers: 0 platform guardrails, 1 tenant rules, 2 escalation (annotated), 3 delegation templates.
- Outcomes combine on the lattice `deny > require_step_up > require_approval > restrict > permit`.
- **Evaluation errors mean deny.**
- Immutable, content-hashed versions.
- Activation needs validation and passing tests; a widening change needs a second approver.
- Symbolic diff (`cedar-policy-symcc`) arrives in Phase 2b.
- No proprietary engine.

## Trade-offs
Cedar gives formal analysis and safe tenant authoring. The cost is Prudent-owned combiner logic (exhaustively tested) and differentiation that cannot rest on the engine, since AWS AgentCore Policy also uses Cedar [V].

## Risks
Cedar Wasm latency on large slices is unmeasured [A]. The symbolic tooling is young (0.1.x) [S].

## Conditions for reconsideration
Tenants demand data-heavy policies (add OPA as a second adapter). Latency misses the budget (move to a native sidecar). Cedar governance changes.
