# ADR-001: Modular monolith with separate API and worker applications

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Prudent's decision path needs low latency and strong consistency between a decision, its counters, its approval state and its evidence. These must commit together. The team is small and the domain boundaries are still being learned. A modular monolith with an API process and a worker process is a proven shape for a multi-tenant regulated platform [R].

## Options considered
(a) Microservices per capability (identity, policy, approvals, evidence). (b) Modular monolith, one deployable. (c) **Modular monolith with two deployables, `api` and `worker`, sharing packages and one database.**

## Decision (recommended)
Option (c). Domain packages have enforced boundaries (dependency-cruiser), one PostgreSQL database, and two processes: `api` (synchronous, latency-sensitive, at least 2 replicas) and `worker` (asynchronous and scheduled). The worker boots a Nest standalone application context, so DI, config validation and services are shared. There is no hand-built composition root.

## Trade-offs
Gains: single-transaction consistency for decision, counters and evidence; one deploy; easy refactoring of boundaries. Costs: one database is a shared failure domain, and the noisy-neighbour risk between async and sync work is controlled only by process separation.

## Risks
Boundary erosion. Mitigated by dependency-cruiser in CI from the first commit and a deep-import fitness test.

## Conditions for reconsideration
A component needs an independent scaling or availability profile that process separation cannot give. The likely first candidate is an MCP or gateway data plane, which would be extracted as its own deployable calling the same decision API.
