# 7. Enforcement architecture

**Status:** Proposed. See ADR-006.

## 7.1 Deciding is not enforcing

A decision only changes reality at an **enforcement point (PEP)**: code that sits on the effect boundary and refuses to perform the effect without a valid permit. Prudent separates these roles:

| Role | Who | Prudent's guarantee |
|---|---|---|
| Decide | Prudent PDP | Correct, explainable, recorded |
| Enforce | PEP, either Prudent's own or the customer's | Only as strong as the PEP's position, which is why Prudent records it |
| Report | PEP to Prudent | Authenticated claim, reconciled |

A rule enforced in one service method is bypassed by every code path that does not call that method; the durable fix is enforcement at the effect boundary, for example a database trigger [R]. **A check that a second door can skip is not a control.**

## 7.2 Enforcement levels

Every decision and every execution report records the level. Policy can *require* a minimum level per action class: for example, `payments:payout.create` requires E2 or above, and a request arriving from an E0 hook gets `deny` (`enforcement_level_insufficient`).

| Level | Where the PEP sits | Strength | Typical use |
|---|---|---|---|
| **E3 Broker** | Prudent executes the action itself, through an integration adapter holding a vaulted, audience-bound credential. The agent never holds a credential for the target system | Strongest: an action without a permit is impossible by construction | SaaS admin actions, refunds via a commerce API, ticketing |
| **E2 Resource** | Prudent SDK guard inside the resource owner's service, wrapping the function that performs the effect. It verifies a signed decision token bound to the action digest | Strong: the resource owner refuses without a token | Payments core, EHR access service, internal APIs |
| **E1 Gateway** | API gateway or MCP gateway (Envoy `ext_authz`, agentgateway, Kong, Prudent MCP gateway) | Medium: bypassable if the backend is reachable directly | HTTP APIs and MCP servers the customer cannot modify |
| **E0 Advisory** | Hook inside the agent framework (LangGraph interrupt, OpenAI Agents SDK guardrail, ACS hook) | Weak: a compromised or injected agent can skip it | UX guidance, early refusal, development |

The research supports pairing levels. OWASP LLM06's mitigations say to "implement authorization in downstream systems rather than relying on an LLM" and to enforce "complete mediation" [V]. The MCP specification notes that local stdio servers bypass any network PEP [V]. **E0 never satisfies a policy that requires E1 or above.**

## 7.3 Decision tokens

On `permit` or `restrict`, the native API returns a **decision token**: a compact JWS signed with a KMS-held EdDSA key, verifiable offline against Prudent's JWKS.

```json
{
  "iss": "https://decide.prudent.example", "aud": "pep:payments-core",
  "jti": "dtk_01J…", "iat": 1766566800, "exp": 1766566860,
  "tid": "ten_…", "env": "production",
  "dec": "dec_01J…", "out": "restrict",
  "dig": "sha256:<action digest>",
  "obl": [{ "type": "cap_amount", "max_minor": 500000000 }],
  "lvl": "E2_resource", "psh": "sha256:<policy set hash>"
}
```

**Rules:**
1. The token is **single-use**. Redemption is the execution report, or for E2 PEPs that can call back, a synchronous `POST /v1/tokens/redeem`. A second redemption fails, enforced by a unique index on `token_jti` in `execution_reports`.
2. The token is **bound to the action digest**. The PEP recomputes the digest from the actual call it is about to perform. On mismatch it does not execute and reports `blocked_digest_mismatch`. This is how a parameter change between decision and execution is caught, which is PSD2-style dynamic linking generalised [S].
3. **Short TTL** of 60 seconds or less. Reservations are released when a token expires unused.
4. **Obligations must be understood.** A PEP that does not recognise an obligation type must not execute.
5. **Offline verification** needs no call to Prudent. Prudent learns the outcome from the report, and reconciliation flags tokens that were never reported.

This generalises two established primitives:
- a signed, parameter-bound preview token, valid only for the exact values it was issued for;
- a signed, time-bounded, fail-closed authorisation hook.

Prudent's version uses asymmetric signatures, because PEPs verify without holding a secret, and it adds single-use semantics and outcome reporting.

## 7.4 PEP behaviour contract (all levels)

```mermaid
sequenceDiagram
  participant A as Agent
  participant PEP as PEP
  participant P as Prudent
  participant S as System of record
  A->>PEP: perform(action, params)
  PEP->>PEP: canonicalise → action digest
  PEP->>P: decide(credential, action, resource, params, idem key)
  alt timeout / error / unknown outcome
    PEP-->>A: refused (fail-closed, unless action class is low-risk fail-open)
  else deny
    PEP-->>A: refused + reason code
  else require_step_up
    PEP-->>A: RFC 9470 challenge / MCP insufficient_scope
  else require_approval
    PEP-->>A: 202 pending + approval status handle (MCP: input_required)
  else permit / restrict
    PEP->>PEP: verify token sig, aud, exp, dig == local digest, obligations understood
    PEP->>S: execute (apply restrict obligations)
    S-->>PEP: result
    PEP->>P: execution report (token, status, outcome digest, obligations fulfilled)
    PEP-->>A: result
  end
```

**Timeouts:**
- The decision call has a hard deadline, defaulting to 1.5 seconds, covering the response body read as well. A deadline that stops at the headers lets a slow body stall the caller [R].
- On timeout the PEP fails closed.
- `fail_open` applies only to action types catalogued at `low` risk. It writes a local evidence record that the SDK uploads later as `decision.unavailable_fail_open`.

## 7.5 Enforcement mechanisms by location

| Location | Mechanism | Phase |
|---|---|---|
| Application middleware | `@prudent/pep` TypeScript SDK: `guard(actionType, fn)` wrapper, NestJS interceptor, Express/Fastify middleware. Python SDK later | 3 (TS), 5 (Py) |
| Tool execution boundary | SDK `guardTool()` wrapping tool implementations, inside the service that owns the tool (E2) | 3 |
| API gateway | Envoy `ext_authz` adapter (gRPC), with agentgateway / Kong through ext_authz. AuthZEN-speaking gateways call Prudent directly | 5 |
| MCP | Prudent MCP gateway: its own audience, its own RFC 9728 metadata, **never passes the client token through** (MCP spec "MUST NOT accept or transit any other tokens" [V]), obtains downstream tokens by token exchange or vaulted credentials, maps `require_approval` to MCP multi-round-trip `input_required` and `require_step_up` to `403 insufficient_scope`. Pins tool definitions by hash and treats `list_changed` as a re-approval event | Later (6) — the mapping onto MCP's 2026-07-28 Multi Round-Trip Request pattern needs a prototype [A] |
| Service-to-service | mTLS (SPIFFE optional) between internal callers. Transaction-token-shaped internal JWT carries the decision id across hops | 5 |
| Integration adapters (broker, E3) | Prudent worker executes against SaaS APIs with vaulted credentials. Each adapter declares its action types and digest canonicalisation | 5 |
| Workflow boundaries | Temporal or Step Functions activity interceptor calling the SDK. LangGraph `interrupt()` on `require_approval` | Later |

## 7.6 Helping SaaS platforms enforce without rebuilding

1. **Wrap the effect, not the architecture.** A single `guard()` around the function that commits the side effect is the minimal change. It does not need a new auth stack, because the agent's credential is passed through to Prudent for verification.
2. **Standard protocol in, standard protocol out.** AuthZEN 1.0 for decisions; RFC 9470 and MCP challenges for step-up; Standard Webhooks for approval callbacks.
3. **Gateway first, resource later.** Teams can start at E1 with zero code change and move action classes to E2 as risk demands. The evidence shows which level each decision had, so the gap stays visible instead of hidden.
4. **Broker mode for SaaS the customer does not own.** E3 adapters let a customer govern agent actions in third-party SaaS by giving Prudent, not the agent, the credential.

## 7.7 Reconciliation

The worker scans for:
- tokens past TTL with no execution report (`decision.unreported`);
- reports with a status inconsistent with the obligations, such as `cap_amount` exceeded according to the reported outcome digest;
- reports for unknown tokens.

Each finding becomes an evidence event and a tenant alert. For E2 and E3 adapters that expose a read API, an optional **outcome verification** step reads the system of record to confirm the effect. That turns a PEP *claim* into a verified fact for high-risk classes (Phase 5).
