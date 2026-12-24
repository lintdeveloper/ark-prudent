# 12. Competitive landscape

**Status:** Research summary as of 24 December 2026.

The full notes, with about 30 product entries, sources, dates and confidence labels, are in `research/notes/competitors.md`. No product was installed or tested.

**Labels used in this chapter:**
- **[V]** verified from official documentation;
- **[C]** vendor claim;
- **[I]** inferred.

## 12.1 Landscape by category

Prudent's five capabilities are abbreviated in the tables below:
- **ID** — identity and delegation
- **PDP** — policy decision
- **PEP** — enforcement
- **HITL** — human approval
- **EVID** — evidence

| Category | Examples | What they actually do | Relationship to Prudent |
|---|---|---|---|
| AI GRC / documentation | VerifyWise, Credo AI, Holistic AI, IBM watsonx.governance, OneTrust | Inventories, risk registers, framework workflows. Runtime control is emerging | OneTrust CORIE (29 Sep 2026) claims allow, stop or human review at the tool call, with a per-action record [C]. It is the most important threat on the GRC side. Credo AI Agent Governor is a research preview, with Claude Code as its only live integration [C]. VerifyWise is a possible *consumer* of Prudent evidence [I] |
| Evidence-centred | Acipta | Signs and timestamps *its own* compliance agents' verdicts [C]. No verifiable runtime enforcement | Overlaps the EVID idea only. Its pages carry inconsistent dates and it has no public API docs [C] |
| Agent firewalls / runtime security | Zenity, Snyk (Invariant), Lasso, SentinelOne (Prompt Security), Pillar, Check Point (Lakera), Palo Alto Prisma AIRS, NeMo Guardrails | Content, intent and injection detection. Inline prevention on specific platforms | Complementary: they judge *content*, while Prudent judges *authority*. Possible signal sources (taint flags) |
| Authorisation and identity with agent features | Permit.io MCP Gateway, AWS AgentCore Policy, Microsoft Agent Governance Toolkit, Okta (Agent SSO, XAA, Okta for AI Agents), Microsoft Entra Agent ID / Agent 365, Auth0 for AI Agents, Aembit, Cerbos, AuthZed, Oso→Temporal | Token-time identity and policy (IdPs); tool-time policy (gateways, AgentCore); in-process libraries (Microsoft toolkit) | The closest competitors and the identity sources Prudent should *accept* |
| AI / MCP gateways | Kong, Cloudflare MCP Portals, agentgateway, LiteLLM, Docker MCP Gateway, Portkey (Palo Alto) | Per-tool access control lists or CEL at the gateway | Distribution partners: Prudent decides, they enforce (E1) |
| Human approval | gotoHuman, LangGraph interrupts, Auth0 async authorization (CIBA + RAR) | Inbox or pause mechanism | Integration targets. CIBA + RAR is a channel Prudent should use |

## 12.2 Capability comparison (closest products)

| Product | ID & delegation | PDP | PEP | HITL | EVID | Limits relative to Prudent |
|---|---|---|---|---|---|---|
| Permit MCP Gateway [V] | ●● trust ceiling, consent with expiry | ●● | ● MCP only | ● (reportedly Enterprise tier) | ● log | MCP-only. Single-organisation focus. Log-grade evidence. Allow/deny/hold only |
| AWS AgentCore Policy [V] | ● | ●● Cedar | ● at the AgentCore gateway | ○ | ● CloudTrail | AWS-only. No approvals |
| Microsoft Agent Governance Toolkit [V/C] | ● DIDs | ●● (YAML / Rego / Cedar) | ● in-process | ● quorum | ◐ Merkle chain claimed, unconfirmed | Runs inside the agent's process: equivalent to E0/E1, not a neutral service. MIT-licensed, so it competes at zero price |
| Okta / Entra [V/C] | ●● | ◐ at token issuance | ◐ at token issuance | ◐ | ● | No per-action, parameter-aware decision |
| Auth0 for AI Agents [V] | ●● Token Vault | ◐ FGA | ○ | ●● CIBA + RAR | ● | No policy engine bound to approvals |
| Aembit [C] | ●● "blended identity" | ● | ● MCP gateway | ○ | ● | No HITL; MCP-centred |
| OneTrust CORIE [C] | ◐ | ● | ◐ mechanism unstated | ● | ● | Depth of enforcement unverified |
| Kong / Cloudflare / agentgateway [V] | ◐–● | ◐ | ●● | ○ | ◐ | Gateway ACLs only |

**Key:** ●● strong · ● present · ◐ partial · ○ absent. No product scores ●● in all five columns.

## 12.3 Market gaps [I]

1. **Per-action decisions for the resource owner.** Products currently decide in one of three ways:
   - IdPs decide when the token is issued.
   - Gateways decide per tool.
   - Security vendors decide on content.

   Few let the system that owns the resource get a parameter-aware decision under a specific mandate through a standard API. AuthZEN 1.0 exists, but no agent-focused vendor leads with it.
2. **An outcome vocabulary beyond allow and deny:** step-up, restrict with obligations, and durable approval.
3. **Approval as a policy-bound state machine.** It should be bound to the request hash, the approver's authority, quorum, expiry and the policy version.
4. **Evidence that covers the outcome and that a third party can verify** without trusting the vendor's database.
5. **One actor model across silos:** Entra, Okta, Auth0, SPIFFE and API keys.
6. **Enforcement beyond MCP:** REST APIs, webhooks and SaaS-native automations.
7. **Multi-tenant embedding:** a SaaS vendor governs agents inside its own product for each of its customers.

## 12.4 Potential differentiation [R]

| # | Differentiator | Why defensible |
|---|---|---|
| 1 | Be the decision-and-evidence layer, not another gateway or IdP. Accept any IdP, expose AuthZEN, enforce through thin adapters | Turns gateways and IdPs into distribution |
| 2 | Mandate as a first-class object, checked per action with cumulative counters | Permit's trust ceiling is the nearest; it has no transaction limits |
| 3 | Five outcomes with obligations the PEP must acknowledge | No surveyed product has all five |
| 4 | Approval bound to the action digest and re-decided at approval time | Closes the stale-approval and parameter-swap class of attack |
| 5 | Evidence that is verifiable, covers the outcome and is checked offline by an open-source verifier | "Audit log" is everywhere; independent verifiability is not |
| 6 | Enforcement level recorded on every decision | Honest about how strong each control is; useful to regulators |
| 7 | Multi-tenant by construction, ready for embedding | Designed in, not retrofitted |

## 12.5 Commercial assumptions to test before the build scales

These are carried to document 20 (never written):
- Will SaaS vendors and banks put an external decision service on their hot path? What latency budget and failure mode will they accept?
- Who is the primary buyer: risk and compliance (pulled by evidence) or platform engineering (pulled by the decision API)? The pilot needs one.
- Will Okta, Microsoft and AWS bundles be "good enough" for customers who have standardised on a single vendor?
- Free open-source alternatives (Microsoft's toolkit, agentgateway, Cerbos, OPA and Cedar) mean value must come from managed multi-tenancy, evidence assurance, approval operations and integrations.
- Is tamper-evident evidence a purchase driver or a checkbox, for financial-services risk and audit teams in the target market?
- Who bears liability when Prudent permits an action that causes loss? Evidence must show what Prudent knew at the moment of decision.
- Market churn: many vendors were acquired in 2025–2026, including Lakera, Prompt Security, Invariant, Portkey, Astrix and the Oso team [V/C]. Partnering bets carry roadmap risk.

**Not yet researched:**
- Google Agent Gateway and Vertex Agent Engine
- Salesforce Agentforce trust layer
- ServiceNow AI Control Tower
- WitnessAI, Noma, Airia, TrueFoundry, Zuplo

The Salesforce and ServiceNow trust layers are the "SaaS governs agents inside its own product" pattern and deserve a follow-up pass.
