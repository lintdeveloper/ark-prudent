# ADR-003: Identity, delegation and the minimal agent registry

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Prudent must identify tenant, application, agent, principal and delegated authority on every request. IdPs (Okta XAA, Entra Agent ID, Auth0) already issue agent-related tokens and decide at issuance time [V/C]. NIST's NCCoE direction is to apply existing standards rather than invent agent identity [V]. RFC 8693 treats nested `act` as informational only [V].

## Options considered
(a) Prudent as a full agent IdP and registry. (b) **Prudent consumes standard credentials, keeps a minimal agent registry and an authoritative server-side delegation store.** (c) Rely entirely on token claims.

## Decision (recommended)
Option (b).
- Tenant is resolved from the verified issuer and client.
- Delegated tokens use RFC 8693 semantics (`sub` = principal, `act` = agent) and RFC 9396 `authorization_details` naming a delegation id.
- Tokens are sender-constrained (DPoP / mTLS) and audience-bound (RFC 8707).
- Every decision dereferences the delegation chain at its current epoch.
- The agent registry holds only id, tenant, application binding, status and optional attestation.
- Approvers must be human principals; separation of duties is checked by person.

## Trade-offs
Revocation takes effect immediately, whatever the token TTL. Prudent never becomes an IdP. The cost is a database read per decision for the delegation chain, cached with epoch checks.

## Risks
Draft standards (transaction tokens, ID-JAG) may change. They sit behind internal interfaces.

## Conditions for reconsideration
A dominant agent-identity standard reaches RFC status with verifiable delegation chains. Prudent would then accept it natively and reduce the server-side chain to a cache.
