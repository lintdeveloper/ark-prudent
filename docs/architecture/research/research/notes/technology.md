# Prudent — Technology Evaluation (research notes)

Status: research input for the architecture blueprint. Nothing here is an approved decision.
Date of research: 24 December 2026.
Stack assumed: TypeScript / NestJS modular monolith, PostgreSQL, Redis + BullMQ, Temporal optional.

## Evidence markers

- **[V]** VERIFIED: read in a primary source this session (spec text, official docs, registry metadata, GitHub release API, or a vendor's own announcement).
- **[S]** SECONDARY: from a search-engine summary, third-party write-up, or my prior knowledge that I did not re-read in a primary source this session.
- **[C]** MY CONCLUSION: reasoning or recommendation. It is not a finding.

Versions and release dates were pulled on 2026-12-24 from `npm view`, the crates.io API, and `gh api repos/<r>/releases/latest` **[V]**:

| Component | Latest | Published |
|---|---|---|
| OPA (`open-policy-agent/opa`) | v1.23.3 | 2026-12-16 |
| `@open-policy-agent/opa-wasm` (npm) | 1.10.0 | npm metadata last modified 2024-11-08 |
| Cedar (`cedar-policy` crate) | 4.16.0 | 2026-12-16 |
| `@cedar-policy/cedar-wasm` (npm) | 4.16.0 | 2026-12-16 |
| Cerbos | v0.58.0 | 2026-11-23 |
| `@cerbos/grpc` | 0.29.4 | 2026-11 |
| OpenFGA | v1.23.1 | 2026-12-10 |
| `@openfga/sdk` | 0.9.8 | 2026-11 |
| SpiceDB | v1.58.0 | 2026-12-14 |
| `@authzed/authzed-node` | 1.6.1 | 2025-10 |
| casbin (npm) | 5.51.1 | 2026-06 |
| SPIRE | v1.17.0 | 2026-12-21 |
| Trillian Tessera | v1.0.4 | 2026-07-16 |
| BullMQ | 6.9.1 | 2026-12-23 |
| `@temporalio/client` | 1.28.0 | 2026-12-09 |
| `@opentelemetry/semantic-conventions` | 1.45.0 | 2026-11 |
| `jose` | 6.3.1 | 2026-12 |

---

## 1. Policy engines

### 1.1 What Prudent needs from a policy engine

Prudent's decision is not a boolean. The product proposition names five outcomes: **permit, deny, require approval, require step-up, restrict** (permit with constraints such as a reduced limit or redacted fields). The engine must also handle:

- ABAC over numbers, time and environment, for example `amount <= delegation.maxAmount && env == "production" && hour in businessHours`.
- Explanation of the decision: which policies determined it.
- Versioned, immutable policy sets, so the evidence records exactly which policy produced a decision.
- Policy written by tenants, which cannot be allowed to read or affect another tenant.
- Static analysis and tests before a policy is activated.
- Low in-process latency, because every gated action pays for the decision.

### 1.2 Open Policy Agent (OPA / Rego)

**Status and governance.**
- **[V]** On 2025-08-20 the OPA blog published a note from the OPA creators saying that they and "many team members from Styra" had joined Apple. It says OPA "remains a CNCF graduated open source project and there are no changes to the project governance or licensing". Maintainers who moved keep their maintainer status, with Apple as their new affiliation.
- **[V]** The same post lists Styra assets moving to the CNCF OPA GitHub org: EOPA (Styra's optimised OPA distribution), OPA Control Plane, the SDKs, and Regal (the Rego linter). The Rego Playground continues to be run by Styra. The post does not mention DAS by name.
- **[S]** Press reports describe the move as an acqui-hire, not an acquisition of Styra. Competitors Oso and Cerbos describe commercial DAS as winding down. Treat that as interested commentary.
- **[V]** The project is still very active: v1.23.3 shipped on 2026-12-16.
- **[S]** v1.23.0 changed bundle-root semantics: the directory containing `.manifest` is now treated as the bundle root, which is a breaking change. Pin OPA versions and read release notes before upgrading.

**Strengths.**
- **[S]** Rego is a general-purpose Datalog-like language, and a policy can return **arbitrary JSON**. A Rego rule can produce `{"effect":"require_approval","approvers":["finance"],"constraints":{"max_amount":5000},"reasons":[...]}`. Non-boolean decisions are native to it.
- **[V]** Decision logs are a first-class feature. Each decision gets a `decision_id`. The log records the `input`, the `result`, and the bundle `revision` (under `bundles`), which pins the policy version. A `data.system.log.mask` policy can erase or upsert JSON-Pointer paths under `/input`, `/result` and `/nd_builtin_cache` before upload, and the event records the paths it masked. This is the most mature decision-log design of all the engines reviewed.
- **[S]** Bundles are signed tarballs of policy and data with a revision, served over HTTP and polled. Testing uses `opa test`, coverage uses `opa test --coverage`, and Regal lints.

**Weaknesses for Prudent.**
- **[S]** Rego is Turing-incomplete but very expressive, and it has no decidable analysis of the form "can these two policies ever disagree?". Correctness rests on tests.
- **[C]** Rego is hard for non-engineers to read. That matters because tenant compliance teams are expected to author or review policy.
- **[C]** Tenant-authored Rego is risky. A Rego module can reference any `data.*` path. Isolation must therefore come from *where* policy runs: one compiled bundle per tenant with no shared `data`. Rego itself cannot guarantee it. Expensive comprehensions also make the cost of a tenant's policy hard to bound.
- **[V]/[C]** For embedding from Node, `@open-policy-agent/opa-wasm` is at 1.10.0, and its npm metadata has not changed since November 2024. Rego compiled to Wasm does not support every built-in natively, so some need host implementations. **[S]** The realistic production topology from Node is the OPA server, run as a sidecar or daemon and called over HTTP on localhost, which adds a process and a network hop. **[C]** The stale npm package is a signal against in-process OPA in a Node monolith.

### 1.3 Cedar

**Language and semantics.**
- **[V]** Cedar returns `Allow` or `Deny` plus **diagnostics**. The diagnostics are the *determining policies*: the satisfied permits for an Allow, or the satisfied forbids for a forbid-caused Deny, and an empty list when no policy matched. They also list the IDs of policies that errored, with the errors.
- **[V]** Semantics are default-deny, a satisfied forbid overrides any permit, and a policy that errors is skipped.
- **[V]** Cedar has **no obligations or advice**. The documentation describes none.
- **[C]** Cedar policies can carry annotations such as `@id("…")` or `@decision("require_approval")`, and annotations come back with the policy. That allows a **post-processing layer**: run several Cedar evaluations, or one evaluation over policy *tiers*, then map the determining policies' annotations to Prudent outcomes. This is a convention built on Cedar, not a feature of Cedar.
- **[S]** Cedar supports policy **templates** with `?principal`/`?resource` slots, which are a natural fit for per-delegation grants. It also supports schema validation (strict typing of entities, attributes and actions), `decimal`/`datetime`/`duration`/IP extension types, and entity tags.
- **[V]** A 2026 advisory affected JSON templates: slot IDs were not validated. Keep cedar-wasm current.

**Formal analysis.**
- **[V]** AWS open-sourced "Cedar Analysis": the Cedar Symbolic Compiler, implemented in Lean, and a reference Analysis CLI. The `cedar-policy-symcc` crate compiles policies and schema to SMT-LIB and checks **equivalence, subsumption, disjointness and always-deny**. The docs say the compiler and verifiers are modelled and verified in Lean, and that it is tested with cvc5 1.3.1.
- **[S]** The crates.io listing for `cedar-policy-symcc` shows 0.1.3 (December 2025). **[C]** The tooling is young, and it is Rust/Lean, not Node.
- **[C]** This is Cedar's decisive advantage for Prudent. Before a tenant's policy change is activated, Prudent can prove properties of it, such as "this change never permits anything the previous version denied" or "no permit is reachable for `transfer` when `amount > tenantCeiling`". That is evidence a regulator can follow. Rego cannot offer it.

**Embedding and ecosystem.**
- **[V]** `@cedar-policy/cedar-wasm` 4.16.0 was released 2026-12-16, in lockstep with the Rust crate. It has a synchronous `nodejs` subpath that loads Wasm with `fs`. **[C]** This puts the evaluator in-process inside NestJS with no sidecar. The latency then depends on entity-slice size, not the network.
- **[V]** Cedar was accepted into the CNCF as a **Sandbox** project on 2025-10-08.
- **[V]** **Amazon Bedrock AgentCore Policy** is built on Cedar. It entered preview in December 2025 and reached GA on 2026-03-03. It intercepts agent→tool traffic at the AgentCore Gateway, lets users author policy in natural language that is converted to Cedar, and was later extended with Bedrock Guardrails support (June 2026, **[S]** detail).
- **[C]** AWS has therefore chosen Cedar as the decision language for agent tool governance. That is both validation of Cedar and direct competition for Prudent.
- **[S]** Amazon Verified Permissions (AVP) is managed Cedar with policy stores, `IsAuthorized` and batch calls, and CloudTrail decision logging. Its multi-tenant guidance is one policy store per tenant or a shared store. **[C]** AVP adds AWS lock-in and network latency, and Prudent needs to be cloud-neutral. Treat AVP as a deployment adapter, not the core.

### 1.4 Cerbos

- **[V]** Cerbos policies are YAML with CEL conditions. **Outputs** are CEL expressions on rules, evaluated when a rule activates or when its condition is not met, and they can return maps and lists. Each output is returned in the response tagged with `src` (the policy#rule) and `val`.
- **[V]** Deny takes precedence over allow when both apply.
- **[S]** Cerbos's own blog says outputs **do not change the effect**, so the application has to honour them.
- **[C]** Cerbos therefore gives semi-native "advice", in a format non-engineers can read. It has no formal analysis. It runs as a Go PDP that Node calls over gRPC/HTTP, or as the commercial Cerbos Hub with an embedded Wasm ePDP.
- **[S]** Cerbos has policy tests, and audit/decision logs with backends.
- **[C]** Cerbos is a credible second choice. It is weaker than Cedar on proofs and depends on a single vendor's roadmap.

### 1.5 OpenFGA / SpiceDB (Zanzibar ReBAC)

- **[V]** OpenFGA moved to **CNCF Incubating** in late 2025: the CNCF blog is dated 2025-11-11 and the project page says 2025-10-28. It supports **conditional relationship tuples** with CEL conditions and per-request contextual tuples.
- **[V]** SpiceDB **caveats** are named CEL expressions with typed parameters, attached to relationships. A check can return `HAS_PERMISSION`, `NO_PERMISSION` or **`CONDITIONAL_PERMISSION`**. The last one means required context is missing: a third value, but about *missing data*, not about approval.
- **[C]** Both engines answer "does a relationship path exist from subject to object?". They are excellent for "is agent A a delegate of user U on account X?" or "is this user in the approvers group for cost-centre Y?". They are a poor fit for limit, velocity and time-window policy and have no obligations.
- **[C]** Use one only if a tenant's resource graph is large and hierarchical, such as folder or document trees. Do not adopt one in the first release. Delegation edges can live in Postgres and be passed into Cedar as entity parents.

### 1.6 Casbin

- **[S]** Casbin is a model-config-driven (PERM) library with a native Node port; the npm package is at 5.51.1 **[V]**. Its effect is allow/deny with configurable combining. There are no obligations, no formal analysis, and weak tooling for explaining a decision.
- **[C]** Casbin is fine for internal RBAC in an admin console. It is not suitable as the governance core, and its policy format is not something tenants should author.

### 1.7 AWS and Google approaches (patterns worth copying)

- **[S]** AWS IAM uses explicit-deny-overrides, permission boundaries, SCPs and session policies, where the effective permission is the intersection. **[C]** Copy the **intersection model** for delegation: effective authority = tenant ceiling ∩ user permissions ∩ delegation grant ∩ agent profile.
- **[S]** Google Cloud IAM uses allow policies with CEL **conditions**, separate **deny policies**, and Principal Access Boundary policies. **[C]** This is the same layered intersection, with CEL as the expression language.
- **[S]** Google Zanzibar (USENIX ATC 2019) is the origin of ReBAC and of "zookies", consistency tokens that prevent the new-enemy problem. **[C]** If Prudent caches delegation state, it needs a monotonic "delegation epoch" in the same spirit, so a revoked delegation is never evaluated from a stale cache.
- **[V]** The OpenID **AuthZEN Authorization API 1.0** was approved as an OpenID **Final Specification** (announced 2026-01-12; vote 2025-12-23 to 2026-01-06). **[S]** It standardises the PEP↔PDP request: subject, action, resource and context in; a `decision` boolean plus an optional `context` out, with evaluations/batch and search APIs. **[C]** Prudent's PDP API should be **AuthZEN-compatible**, extending the response `context` to carry the Prudent outcome and obligations. Third-party PEPs and gateways that speak AuthZEN can then call Prudent unchanged, and the engine stays swappable. This costs little and is a real differentiator.

### 1.8 Comparison

| Criterion | OPA/Rego | Cedar | Cerbos | OpenFGA/SpiceDB | Casbin |
|---|---|---|---|---|---|
| ABAC on amounts, time, environment | Strong | Strong (typed: decimal, datetime) | Strong (CEL) | Weak (CEL caveats only) | Moderate |
| Non-boolean outcomes | **Native** (any JSON) | No (annotations + wrapper) | Outputs (advisory) | Tri-state on missing context | No |
| Formal analysis | No | **Yes** (SMT, Lean-verified) | No | No | No |
| Policy versioning | Signed bundles + revision | App-managed (AVP: policy store) | Policy repo / Hub | Model versions (OpenFGA authorization model IDs **[S]**) | App-managed |
| Decision logs | **Built in**, with masking | App-built (AVP: CloudTrail) | Built in | Changelog/watch APIs | No |
| Node embedding | Wasm package stale; sidecar in practice | **In-process Wasm**, current | Sidecar PDP (gRPC) | Remote server | Native JS |
| Tenant-authored safety | Weak (global `data`, unbounded cost) | **Strong** (schema-validated, no I/O, bounded, analysable) | Moderate (scoped policies) | N/A | Weak |
| Governance | CNCF graduated; maintainers at Apple | CNCF sandbox; AWS-led | Vendor | CNCF incubating / vendor | Apache |

### 1.9 Recommendation

**[C] Recommendation.**
1. Use **Cedar, embedded in-process through `@cedar-policy/cedar-wasm`, as the decision core**.
2. Wrap it in a **Prudent Decision Layer** that turns several Cedar evaluations into the five-valued outcome. The evaluation order is a lattice: *deny > step-up > require-approval > restrict > permit*. The proposed tiers:
   - **Tier 0: platform guardrails.** Owned by Prudent, not editable by tenants, and forbid-only. Examples: cross-tenant access, an expired delegation.
   - **Tier 1: tenant hard limits.** Forbids and the ceiling permits.
   - **Tier 2: escalation policies.** Each permit evaluated in this set carries an `@outcome("require_approval"|"step_up"|"restrict")` annotation and an `@obligation` JSON annotation. A *satisfied* escalation policy escalates the outcome.
   - **Tier 3: delegation grants.** Cedar templates instantiated per delegation.
   Each tier is a separate `PolicySet` evaluated against the same request and entity slice. The wrapper combines the results and records every determining policy ID.
3. Expose the PDP through an **AuthZEN 1.0-compatible API**, with the Prudent outcome and obligations in `context`.
4. Version policy sets immutably in Postgres: content hash, author, and an approval record. Run `cedar validate` against the tenant schema, and a **symbolic-analysis gate** (`cedar-policy-symcc`, run in a Rust sidecar job or CI container, never in the request path) that reports permission *widening* compared with the active version. Widening requires a second approver.
5. Decision logs are Prudent's own design, modelled on OPA's: decision_id, input digest plus masked input, outcome, determining policy IDs, policy-set hash, entity-slice hash, latency. They go into the audit chain (section 3).

**Trade-offs.**
- Cedar's lack of obligations is a real gap. The wrapper is Prudent code that must be tested exhaustively, and its tier convention is not portable to other Cedar tools.
- The Cedar ecosystem is younger than OPA's, and it is AWS-led and only at CNCF Sandbox.
- AWS AgentCore Policy competes in the same space with the same language. That cuts both ways: it validates Cedar and makes a "we use Cedar" story undifferentiated.

**Reconsider if:**
- (a) tenants demand arbitrary data lookups inside policy, such as "deny if vendor is on this list" over large datasets. OPA with data bundles fits that better.
- (b) cedar-wasm performance on large entity slices misses the latency budget. Target p99 under 5 ms for evaluation; this is an assumption until measured.
- (c) AuthZEN-speaking PDP products become commodity and the engine stops mattering.
- (d) Cedar governance changes.

**Keep the engine behind a `PolicyEngine` port** so OPA can be added as an adapter later without changing the decision contract.

---

## 2. Identity and delegation

### 2.1 Standards inventory (status verified against RFC Editor metadata)

| Spec | Status / date | Relevance to Prudent |
|---|---|---|
| RFC 8693 OAuth 2.0 Token Exchange | Proposed Std, Jan 2020 **[V]** | Mints a delegated token: `subject_token` = user, `actor_token` = agent. Carries the `act` and `may_act` claims |
| RFC 9396 Rich Authorization Requests | Proposed Std, May 2023 **[V]** | `authorization_details` as typed JSON objects ("payment up to €500 to IBAN X"). The natural carrier for delegation **D** |
| RFC 9470 Step-Up Authentication Challenge | Proposed Std, Sep 2023 **[V]** | `WWW-Authenticate: Bearer error="insufficient_user_authentication", acr_values=…, max_age=…`. Maps directly to the **step-up** outcome |
| RFC 9449 DPoP | Proposed Std, Sep 2023 **[V]** | Sender-constrained tokens for agent runtimes that cannot do mTLS |
| RFC 8705 mTLS client auth + certificate-bound tokens | Proposed Std, Feb 2020 **[V]** | Sender-constrained tokens for server-to-server PEP↔PDP and enterprise workloads |
| RFC 7662 Token Introspection | Proposed Std, Oct 2015 **[V]** | Real-time token validity check, used for revocation-sensitive actions |
| RFC 7009 Token Revocation | Proposed Std, Aug 2013 **[V]** | Client-initiated revocation endpoint |
| RFC 9068 JWT Profile for Access Tokens | Proposed Std, Oct 2021 **[V]** | Standard claims for JWT access tokens (`client_id`, `acr`, `auth_time`) |
| RFC 8707 Resource Indicators | Proposed Std, Feb 2020 **[V]** | Audience-restricted tokens. Mandatory in MCP |
| RFC 9728 Protected Resource Metadata | Proposed Std, Apr 2025 **[V]** | Resource servers advertise their authorization servers. Mandatory in MCP |
| RFC 9207 AS Issuer Identification | Proposed Std, Mar 2022 **[V]** | Mix-up defence. MCP 2026-07-28 now requires clients to validate a present `iss` |
| RFC 7523 JWT bearer grant | Proposed Std, May 2015 **[V]** | Basis of ID-JAG |
| OpenID CIBA Core 1.0 | OpenID Final (2021) **[S]** | Out-of-band approval on the user's own device (poll, ping, or push modes) |
| draft-ietf-oauth-transaction-tokens | -11 (rev dated 2026-07-30; datatracker record updated 2026-08-21); WG state "Waiting for Write-Up", IESG milestone Dec 2026 **[V]** (datatracker API) | Short-lived, call-chain-scoped tokens that carry immutable request context inside a trust domain |
| draft-ietf-oauth-identity-assertion-authz-grant (ID-JAG) | -06, 2026-10-31 **[V]** (datatracker API) | Enterprise IdP-mediated cross-app access. MCP's "Cross App Access" / enterprise-managed authorization builds on it |
| draft-klrc-aiagent-auth (Kasselman, Parecki, Campbell et al.) | -03 (datatracker record 2026-09-09) **[V]**; content summary **[S]** | Individual draft: a BCP-style framework applying existing OAuth/WIMSE standards to agents and listing gaps |
| draft-ietf-wimse-aims (AI Identity Management System) | -01, 2026-11-02 **[V]** (datatracker API); content summary from -00 **[S]** | WIMSE WG document integrating existing standards for agent workloads |
| draft-ietf-oauth-identity-chaining | -17, 2026-12-16 **[V]** | Cross-trust-domain chaining (token exchange + JWT grant); basis for ID-JAG/XAA |
| draft-ietf-oauth-v2-1 | -18, 2026-12-11 **[V]** (MCP still cites -13) | OAuth 2.1 consolidation; still a draft |
| draft-ietf-oauth-client-id-metadata-document | -03, 2026-11-02 **[V]** (MCP cites -00) | CIMD, MCP's preferred client registration |
| RFC 9901 SD-JWT | Proposed Std, Nov 2025 **[V]** | Selective disclosure: optional for evidence/delegation credentials revealing minimal claims |
| draft-chen-oauth-agent-authz-use-cases | -05, Oct 2026 **[S]** | Defines delegation chains as sequences of attenuating grants |
| draft-cea-list-vaultys-oauth-agent-deleg-reqs-gaps | -00, Nov 2026 **[S]** | Gap analysis: nested `act` ancestry is neither guaranteed complete nor cryptographically verifiable |
| OpenID Foundation whitepaper "Identity Management for Agentic AI" | 2025-10-07 (arXiv 2510.25819) **[V]** | From the AI Identity Management Community Group. Existing frameworks cover simple in-enterprise agents but break down across organisations and for autonomous agents; warns about agent identity fragmentation |
| OpenID AuthZEN Authorization API 1.0 | Final, Jan 2026 **[V]** | PEP↔PDP contract (section 1.7) |
| SPIFFE / SPIRE | SPIRE v1.17.0, 2026-12-21 **[V]**; CNCF graduated **[S]** | Workload identity (X.509/JWT SVIDs) for PEP sidecars and agent runtimes in customer infrastructure |

**[V] RFC 8693 semantics that matter.**
- *Delegation*: A keeps its own identity and acts for B. This differs from *impersonation*, where A is "indistinguishable from B".
- In nested `act` claims, "the outermost act claim represents the current actor". Prior actors are "informational only" for access control.
- `may_act` states that a party "is authorized to become the actor".

**[C]** The "informational only" rule is a real gap for agent chains, where agent A calls agent B, which calls a tool. The Nov-2026 gap-analysis draft makes the same point. Prudent must therefore **not rely on nested `act` for authorization**. It should keep its own delegation chain record and check it.

### 2.2 MCP authorization (current revision: 2026-07-28)

**[V]** The current MCP specification revision is **2026-07-28**, which supersedes 2025-11-25. Facts from the authorization page and changelog:

**Authorization model.**
- Authorization is OPTIONAL. When it is used over HTTP, MCP servers are **OAuth 2.1 resource servers** (the spec references draft-ietf-oauth-v2-1-13).
- MCP servers **MUST** implement RFC 9728. Clients **MUST** use it for authorization-server discovery.
- Clients **MUST** send the RFC 8707 `resource` parameter in both the authorization and the token requests, set to the server's canonical URI.
- Servers **MUST** validate that the token's audience is themselves.

**Token passthrough.**
- Servers "**MUST NOT accept or transit any other tokens**".

**Client registration.**
- Preferred mechanisms are Client ID Metadata Documents (SHOULD), pre-registration, or DCR.
- **DCR (RFC 7591) is deprecated as of 2026-07-28.**

**Issuer validation.**
- RFC 9207 `iss` validation is now required of clients when `iss` is present.
- Client credentials must be keyed by issuer.

**Step-up.**
- Step-up is **scope-based**: a 403 with `WWW-Authenticate: Bearer error="insufficient_scope", scope=…, resource_metadata=…`.
- The client re-authorises with the union of scopes.

**Extensions.**
- Authorization extensions (including enterprise-managed authorization / XAA) live in the `modelcontextprotocol/ext-auth` repository.

**Other protocol changes relevant to a PEP.**
- The protocol is now **stateless**: no `initialize` handshake and no `Mcp-Session-Id`.
- Every request carries `_meta` protocol version, client capabilities, and SHOULD carry `clientInfo`.
- Streamable HTTP POSTs require `Mcp-Method`/`Mcp-Name` headers.
- OTel `traceparent` propagation in `_meta` is documented (SEP-414).
- Tasks moved to an extension.
- A new **Multi Round-Trip Request** pattern, `resultType: "input_required"`, replaces server-initiated elicitation.

**[V] Security best practices page.**
- **Confused deputy:** MCP proxy servers that front third-party APIs with a static client ID **MUST** implement per-client consent, keeping a registry of approved `client_id`s per user.
- **Token passthrough** is an explicit anti-pattern: it bypasses audience-bound controls and turns the server into an exfiltration proxy.
- The page also covers SSRF during metadata discovery.

**[C] Implications for Prudent.**
1. **The MCP header and `Mcp-Name` make tool-level policy enforceable at an HTTP gateway** without parsing the JSON-RPC body. Statelessness makes each request independently decidable, which is good for a PEP.
2. **MRTR `input_required` is the protocol-native way to pause a tool call for human approval or step-up.** A Prudent MCP gateway can return `input_required` with a URL-mode elicitation pointing to the approval page, and the client retries carrying `requestState`. This is cleaner than holding connections open. Prudent should build its MCP enforcement point on MRTR. This needs a prototype; it is an assumption until one exists.
3. **Prudent must never forward the agent's inbound token to downstream APIs.** It does RFC 8693 token exchange, or uses vaulted per-tenant downstream credentials, to mint audience-bound downstream credentials. This is a hard architectural rule.
4. Prudent's own APIs should publish RFC 9728 metadata and accept audience-bound tokens. Prudent can then itself be a compliant MCP server or resource server.

### 2.3 How Prudent should represent "agent X acting for user Y in tenant T with delegated authority D" [C]

**The Actor Context** is an internal, canonical structure, normalised from whatever credential arrived:

```
ActorContext {
  tenant:        { id, environment: "sandbox"|"production", status }
  application:   { client_id, credential_kind: "mtls"|"dpop"|"private_key_jwt"|"api_key", cnf_thumbprint }
  agent?:        { id, issuer, version, runtime_attestation?: SPIFFE ID | none }   // minimal registry entry
  principal:     { kind: "user"|"service"|"organisation", id, idp_issuer, acr, amr, auth_time }
  delegation?:   { id, grantor: principal, grantee: agent, chain: [delegation ids],
                   authorization_details: RFC 9396 objects, not_before, expires_at,
                   epoch, status }
  credential:    { jti, iss, aud, exp, sender_constrained: bool, introspected_at? }
}
```

**Wire representation, in order of preference.**
1. **An access token minted by RFC 8693 exchange at Prudent's token service** (or at the customer's AS with Prudent as resource server):
   - `sub` = user Y; `act` = `{sub: agent X, client_id}`.
   - `authorization_details` = RAR objects of a Prudent type such as `"type":"prudent:delegation"`, carrying the `delegation_id` and limits.
   - `aud` = the target resource (RFC 8707).
   - `cnf` = a DPoP JKT or mTLS x5t#S256 binding.
   - A **tenant claim** set by the issuer, never by the client.
2. **Inside Prudent's own trust domain**, once the edge has validated the credential, convert it into a **Transaction Token**-shaped internal JWT. Short TTL, carrying `txn`, `sub`, the `act` chain, and the `delegation_id`, so that internal modules and workers do not re-parse external tokens. The transaction-tokens draft is not yet an RFC, so implement the shape behind an internal interface.
3. **Legacy integrations** use an API key plus signed `X-Prudent-Actor`/`X-Prudent-Delegation` headers. This is lower assurance and must be marked as such in the evidence.

**Validation pipeline at every decision.**
1. Verify the signature against cached JWKS, with key rotation by `kid` and a forced refresh on an unknown `kid`. Check `iss` against the tenant's registered issuers, then `aud`, `exp`, `nbf`, and `iat` skew.
2. Verify sender-constraint proof: the DPoP proof (`htm`, `htu`, `iat`, `jti` replay cache in Redis, `ath`), or the mTLS thumbprint.
3. Resolve the tenant from the **credential's issuer and client registration**, never from a request header.
4. Load the delegation by id. Check `status=active`, the time window, that the grantor is still active, and that the **epoch equals the current epoch**.
5. Build the Cedar entity slice from that record. The token says *which* delegation; Prudent's store says *what it currently is*. This makes revocation immediate, whatever the token's TTL.
6. For high-risk outcomes, do live introspection (RFC 7662) against the upstream IdP when the tenant has configured it.

**Revocation and rotation.**
- Revoking a delegation bumps its epoch and status in Postgres and publishes an invalidation (Redis pub/sub) to drop cached entity slices. Every derived credential becomes useless at the next decision, because each decision dereferences the delegation.
- Access tokens stay short-lived, 5 minutes or less.
- Prudent exposes an RFC 7009 revocation endpoint for its own tokens, and consumes upstream revocation through introspection or OpenID Shared Signals/CAEP events. CAEP was not verified this session and should be a later phase.
- Signing keys are KMS-held and rotated through a JWKS overlap window.

**Out-of-band approval and step-up.**
- **Step-up**: return an RFC 9470 challenge (`acr_values`, `max_age`) for human-in-session flows, or a scope challenge for MCP.
- **Approval from the principal themselves**: CIBA, where Prudent or the tenant IdP sends a backchannel auth request to user Y's device carrying a `binding_message` that describes the action.
- **Approval from a third party** (a checker or manager) uses Prudent's approval workflow (section 4), not CIBA, because CIBA authenticates the *subject*, not an arbitrary approver.

**SPIFFE.** Use it where Prudent PEPs or agent runtimes run inside customer clusters, as workload identity for mTLS to the PDP. Do not make it a first-release requirement.

**Agent registry scope.** The minimum is an agent id, owning tenant, issuer/client binding, status (active/suspended), optional attestation, and the delegations that reference it. Nothing about lifecycle, orchestration, or deployment. This keeps to the boundary set in the brief.

---

## 3. Tamper-evident audit

### 3.1 Options

- **[V] RFC 9162, Certificate Transparency v2.0, is EXPERIMENTAL (Dec 2021).** Its value to Prudent is the data structures, not the protocol: Merkle tree hashing, inclusion proofs (one entry is in the log) and consistency proofs (the log only appended between two sizes). **[S]** The C2SP `tlog-checkpoint` / signed-note and `tlog-tiles` formats are the modern lightweight descendants used by Go's checksum DB and by Sigstore.
- **[V] Trillian Tessera v1.0** is GA. The latest is v1.0.4, released 2026-07-16. It is a Go library for C2SP tlog-tiles logs, where tiles are static, CDN-friendly files.
- **[V] Sigstore Rekor v2** reached GA on a Tessera tile backend, replacing Trillian, with per-year log shards.
- **[S]** Tessera backends include POSIX, GCP, AWS and MySQL.
- **[C]** Running Tessera means a Go service: not hard, but a second runtime. The public Rekor log is **not** appropriate for tenant audit data, because it is public. It *could* anchor Prudent checkpoint hashes, which contain no tenant data.
- **[V] RFC 3161 Time-Stamp Protocol** (Proposed Std, Aug 2001). A TSA signs (hash, time). **[C]** Cheap, standard external anchoring. Qualified eIDAS TSAs add legal weight in the EU. Timestamp checkpoint roots periodically, not each event.
- **[V] S3 Object Lock, compliance mode**: "a protected object version can't be overwritten or deleted by any user, including the root user", and the retention period cannot be shortened. The only early deletion is closing the AWS account. It requires versioning. Legal holds and variable/event-based retention are available. Cohasset has assessed it for SEC 17a-4, CFTC and FINRA. **[C]** This is the right WORM sink for sealed evidence segments. Governance mode is for testing only.
- **[V] Amazon QLDB** reached end of support on **2025-07-31**, announced in mid-2024 through documentation and customer email. AWS's migration guidance was Aurora PostgreSQL. InfoQ notes that Aurora PostgreSQL does not provide an immutable history, so audit must be built outside it. **[C]** Do not depend on any managed "ledger database". The QLDB shutdown shows the evidence format must be portable and independently verifiable, not tied to a vendor.
- **[S] Evidence envelopes.**
  - DSSE (Dead Simple Signing Envelope) signs `payloadType` plus payload using PAE, which avoids canonicalisation ambiguity.
  - The in-toto Attestation Framework puts a typed `predicate` in a `Statement` with subjects identified by digest.
  - **[C]** A Prudent decision-evidence predicate type, `https://prudent.dev/attestation/decision/v1`, inside DSSE is a clean, tool-compatible export unit. Existing cosign/in-toto verifiers can check signatures even before they understand the predicate.

### 3.2 PostgreSQL append-only plus hash chain: known pitfalls [C]

1. **Triggers do not stop a superuser or table owner.** They stop application mistakes, not insiders. Revoke UPDATE/DELETE/TRUNCATE from the app role, use a separate owner role, and add `BEFORE UPDATE OR DELETE` triggers that raise. Real tamper evidence comes from **external anchoring**, not from Postgres.
2. **A single global hash chain serialises every write**: each row needs the previous hash. Use **per-tenant chains**, with an advisory lock or a `chain_head` row taken `FOR UPDATE` per tenant. Seal periodically into a Merkle tree **over the tenant chain heads**, so per-tenant throughput stays independent.
3. **Hash a canonical encoding.** Use RFC 8785 JCS (not verified this session) or a fixed binary layout, never `jsonb::text`, whose key order and whitespace are not something a verifier can depend on.
4. **Hashing a row that references mutable rows proves nothing about them.** Embed the policy-set hash, the entity-slice hash and the masked input digest in the evidence record itself.
5. **Partitioning, retention and erasure.** Under GDPR, data subjects can request erasure, which conflicts with immutability. Hash-chain **commitments** (salted digests) of personal data and keep the plaintext in a separately deletable store. Deleting the plaintext leaves the chain verifiable, which is crypto-shredding by design.

### 3.3 Recommended design for the first release (proportionate)

**[C] Layered recommendation.**
- **L1, write path.** An `evidence_events` table that is append-only by privileges and triggers.
  - Row fields: `tenant_id, seq, prev_hash, event_hash, canonical_payload, payload_commitments, decision_id, created_at`.
  - Use a per-tenant chain with `seq` gap-free under a per-tenant lock.
  - Write the event in the **same transaction** as the state change it records, for example approval granted. That is an outbox pattern.
- **L2, sealing.**
  - A BullMQ repeatable job runs every N minutes, default 5.
  - It builds an RFC 9162-style Merkle tree over the new events of every tenant, ordered, using RFC 6962/9162 leaf and node hash prefixes.
  - It writes a **signed checkpoint** (C2SP signed-note format: origin, size, root hash, signature by a KMS key) to a `checkpoints` table.
  - It writes the sealed segment as JSONL, with the checkpoint and the Merkle tree, to **S3 Object Lock compliance mode**.
  - Inclusion proofs are computed on demand.
- **L3, external anchoring.**
  - Timestamp every checkpoint root through RFC 3161 with a commercial or qualified TSA, and store the token alongside it.
  - Optionally publish the checkpoint hash to a public log, or let tenants **witness** checkpoints by pulling and countersigning them.
  - Expose a `GET /checkpoints/latest` endpoint so tenants can store checkpoints themselves. That is the cheapest strong guarantee: Prudent then cannot rewrite history without the tenant noticing.
- **L4, export.** An evidence bundle per case, decision, or time range contains:
  - (a) the JSONL events;
  - (b) Merkle inclusion proofs;
  - (c) consistency proofs between checkpoints;
  - (d) the signed checkpoints plus RFC 3161 tokens;
  - (e) the policy-set source and hashes, plus the approval records;
  - (f) a manifest wrapped as a DSSE / in-toto Statement.
  Ship a small **open-source offline verifier CLI** so verification does not require trusting Prudent.
- **Deferred:** Tessera tile logs, public transparency, multi-party witnessing networks. Adopt Tessera when volume or tenant demand justifies a Go service. The checkpoint format above is chosen to be compatible with it.

**Trade-off.** Sealing every five minutes leaves a short window in which an insider with DB superuser rights could rewrite unsealed events undetected. Mitigations are a shorter interval for high-risk tenants, and streaming event hashes to a second store under different administration.

---

## 4. Durable approvals and workflow

### 4.1 Requirements [C]

A held action must survive restarts, expire, escalate after a timeout to a secondary approver, support quorums ("2 of the finance group") and separation of duties (the requester cannot approve), and be cancelled when the delegation is revoked. It must then **resume exactly once**: the held action executes at most once, with the approved parameters bound by hash. Volumes are modest: approvals are human-scale. Correctness matters more than throughput.

### 4.2 Options

| | Temporal | BullMQ delayed jobs | DB state machine + timer sweeper |
|---|---|---|---|
| Durability | Event-sourced history, deterministic replay **[S]** | Redis persistence. Delayed jobs survive restarts if Redis AOF/replication is configured **[S]** | Postgres. Same durability as the evidence |
| Timers | Durable timers of any length; signals for approve/deny **[S]** | Delayed job per deadline. Cancel or replace on state change | `expires_at` and `escalate_at` columns, scanned by a periodic job with `FOR UPDATE SKIP LOCKED` |
| Exactly-once resume | Workflow semantics; activities still need idempotency **[S]** | At-least-once; idempotency required | Conditional `UPDATE … WHERE state='pending' RETURNING` is the arbiter |
| Ops cost | Temporal cluster or Cloud, plus a new runtime model with workflow determinism constraints. TS SDK 1.28.0 **[V]** | Already in the stack; BullMQ 6.9.1 **[V]** | None new |
| Auditability | The workflow history is a second source of truth that must be reconciled with evidence | Job state is ephemeral, so it is not evidence | The **state table is the evidence source**, in the same transaction as the evidence events |
| Fit for multi-step sagas | Excellent | Poor | Moderate |

### 4.3 Recommendation [C]

**Approvals.**
- Make the **Postgres state machine authoritative**: `approval_requests` with states `pending → approved|denied|expired|cancelled|executed|execution_failed`.
- DB constraints enforce legal transitions, and each transition is a single conditional UPDATE that writes its evidence event in the same transaction.
- **BullMQ delayed jobs serve only as wake-ups** for expiry and escalation deadlines, with job id = `approvalId:deadlineKind:version`.
- A **periodic sweeper** catches any wake-up that was missed. A Redis loss can then delay an expiry by one sweep interval, but cannot lose it.

**Temporal.**
- Do not introduce Temporal for approvals in the first release.
- Introduce it when Prudent orchestrates **multi-step compensating execution** across downstream SaaS systems, such as execute → verify → reverse on failure.
- If adopted, Temporal **orchestrates**; Postgres stays the system of record.

**Approval-time rule.** At approval time, **re-evaluate policy**. The world may have changed: the delegation may be revoked or the limit consumed. Bind the approval to `hash(action parameters)`, so the executed action is exactly the approved one.

Temporal should be adopted as a hard dependency or not at all, never as an optional component that silently disappears.

---

## 5. OpenTelemetry and decision-log formats

- **[V]** The GenAI semantic conventions now live in a **dedicated repository**, `open-telemetry/semantic-conventions-genai`; its first release was v0.1.0 on 2026-11-21. The opentelemetry.io agent-spans page says it is no longer maintained there.
- **[V]** Documents cover `invoke-agent`, `execute-tool`, `client-create-agent`, `plan`, `retrieval`, `evaluation`, `client-memory`, and inference, plus a separate **MCP** convention set (`mcp.client`/`mcp.server` spans, `mcp.method.name`, `mcp.session.id`, `mcp.protocol.version`, operation-duration metrics).
- **[V]** These are all **Status: Development**.
- **[V]** Attributes include `gen_ai.operation.name` (for example `execute_tool`), `gen_ai.agent.name` (which MUST be low-cardinality), `gen_ai.conversation.id`, `gen_ai.tool.name`, `gen_ai.tool.type`, `gen_ai.tool.call.id`, and opt-in `gen_ai.tool.call.arguments` / `.result`, with `_ref` variants for externally stored content.
- **[V]** MCP 2026-07-28 documents `traceparent`, `tracestate` and `baggage` propagation in `_meta`.
- **[C]** No OTel convention exists for *authorization decisions*. Prudent should:
  1. Emit a span `prudent.decide` as a child of the caller's `execute_tool` / `mcp.server` span.
  2. Use attributes in a `prudent.*` namespace: `prudent.decision.id`, `prudent.decision.outcome`, `prudent.policy_set.hash`, `prudent.tenant.id` (hashed if exported to a shared collector), `prudent.delegation.id`, `prudent.evaluation.duration_ms`.
  3. Never put tool arguments or PII in spans by default.
  4. Pin the semantic-conventions package version, because Development conventions will change.
  5. Correlate by putting `trace_id`/`span_id` into the evidence record, as OPA's decision log also does.
  The **evidence chain stays the system of record. OTel is diagnostics only and must never be treated as audit**: traces are sampled, mutable and lossy.
- **[V] OPA's decision log** is the reference format. Copy its fields: `decision_id`, `path`, `input`, `result`, `bundles{name:{revision}}`, `timestamp`, `requested_by`, `labels`, `trace_id`/`span_id`, `metrics`, `erased`/`masked`.
- **[S] AuthZEN.** Decision correlation through request `context` ids.
- **[C]** Prudent's decision record = the OPA-style fields + the Cedar determining policy IDs per tier + the outcome lattice result + obligations + actor-context digest + an evidence `event_hash`.

---

## 6. Summary of recommendations [C]

1. **Policy.** Cedar 4.x, in-process via cedar-wasm, behind a `PolicyEngine` port.
   - A Prudent tiered-evaluation wrapper produces permit / deny / require_approval / step_up / restrict with obligations.
   - An AuthZEN 1.0-compatible PDP API.
   - Symbolic analysis as an activation gate for tenant policy changes.
   - Add OPA as an adapter only if data-heavy policy is demanded.
   - Do not use ReBAC in the first release.
2. **Identity.**
   - Use an RFC 8693 delegated token (`sub` = user, `act` = agent), with RFC 9396 `authorization_details` carrying the delegation reference, RFC 8707 audience, and DPoP or mTLS binding.
   - Resolve the tenant from issuer and client, never from a header.
   - Every decision dereferences a server-side delegation record with an epoch, so revocation is instant.
   - Use RFC 9470 or an MCP scope challenge for step-up, and CIBA for self-approval.
   - Never pass tokens through.
   - Build the MCP PEP on the 2026-07-28 stateless + MRTR model.
3. **Audit.**
   - Per-tenant Postgres hash chains written in-transaction.
   - Periodic Merkle checkpoints in C2SP signed-note format, signed with a KMS key and RFC 3161 timestamped.
   - Sealed JSONL segments in S3 Object Lock compliance mode.
   - DSSE / in-toto evidence bundles and an open-source offline verifier.
   - Tessera deferred.
4. **Approvals.** A Postgres state machine as the authority, BullMQ delayed jobs plus a sweeper for deadlines, re-evaluation at approval time, and parameter-hash binding. Temporal is deferred until multi-step compensating execution exists.
5. **Telemetry.** OTel spans under the `prudent.*` namespace, linked to the GenAI and MCP conventions (Development status, so pin the version), and never used as evidence.

## 7. Open items and things not verified

- Cedar Wasm evaluation latency at realistic entity-slice sizes: not measured.
- AVP quotas and pricing: not checked.
- The CIBA spec text and OpenID Shared Signals/CAEP status: not re-read this session.
- RFC 8785 JCS: cited from memory.
- The `ext-auth` repository's current extension list, and whether enterprise-managed authorization is stable there: not read.
- The exact datatracker state of the agent-auth individual drafts: they may have newer revisions than the search index showed.
- Tessera backend list: secondary source.
- BullMQ 6.x breaking changes since 5.x: not read.
