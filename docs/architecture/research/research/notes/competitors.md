# Prudent: competitive landscape research notes

**Status:** Research notes. These are not a decision.
**Compiled:** 24 December 2026, from web research run the same day.
**Method:** Vendor docs, product pages, changelogs, press releases and GitHub, through web search and page fetches. Nothing was signed up for, installed or run. No product was tested.

## Confidence labels

- **VERIFIED.** Stated in official product documentation, a spec or code that I read directly or through a fetched doc page. "Verified" means the docs say so. It does not mean I watched it work.
- **VENDOR CLAIM.** Stated only in marketing, press releases or blogs.
- **INFERRED.** My own reading, or a secondary or competitor source.

Some facts come from search-result summaries and not from a page I fetched myself. Those are marked as VENDOR CLAIM or INFERRED, even when the domain is official.

## Prudent's five capabilities (the columns used below)

| Code | Capability |
|---|---|
| **ID** | Identity and delegation: tenant, app, agent, the user the agent acts for, and the delegated authority |
| **PDP** | Policy decision: permit, deny, require approval, require step-up, or restrict |
| **PEP** | Enforcement at a real execution point: gateway, middleware, tool-call boundary or adapter |
| **HITL** | Human approval for sensitive actions |
| **EVID** | Tamper-evident, independently auditable decision and outcome evidence |

---

## 1. Headline findings

1. **The market consolidated hard in 2025–26.**
   - Lakera was bought by Check Point. The deal was announced 16 Sep 2025 and has completed.
   - Prompt Security was bought by SentinelOne. The deal was announced Aug 2025.
   - Invariant Labs was bought by Snyk on 24 Jun 2025.
   - Protect AI was folded into Palo Alto Prisma AIRS.
   - Portkey was bought by Palo Alto Networks. The deal was announced 30 Apr 2026 and completed 29 May 2026.
   - Astrix was bought by Cisco. Completion was noted in a 29 Jun 2026 update.
   - The Oso team joined Temporal on 6 Oct 2026. A secondary source says Oso Cloud went to "Tiny".
   - Aserto ceased operations in Apr 2025. Topaz continues as open source.
   - Apple acqui-hired the Styra/OPA maintainers in Aug 2025. OPA stays in the CNCF.
   - Takeaway: standalone "agent firewall" and "agent authz" startups are being absorbed into security suites, and the suites sell to the CISO.
2. **Tool-call PDP+PEP is no longer novel.** All of these now evaluate policy at the MCP or tool-call boundary:
   - AWS AgentCore Policy (Cedar). GA 3 Mar 2026.
   - Permit MCP Gateway. Launched Mar 2026.
   - Kong MCP Tool ACLs. Kong 3.13, Jan 2026.
   - agentgateway (CEL).
   - Cloudflare MCP Portals. GA 24 Sep 2026.
   - LiteLLM `pre_mcp_call`.
   - Docker MCP policy (Cedar).
   - Microsoft Agent Governance Toolkit. MIT licence, Apr 2026.
   - Cerbos with agentgateway.

   "We intercept tool calls and evaluate policy" is table stakes, not a differentiator.
3. **Identity and delegation for agents is being standardised by the IdP majors:**
   - Okta Cross App Access (XAA) is built on the IETF ID-JAG draft (draft-06, Oct 2026). Okta's 24 Aug 2026 release calls XAA "the official Enterprise-Managed Authorization extension for the Model Context Protocol".
   - Okta Agent SSO is GA and free in core SSO plans.
   - Okta for AI Agents has been GA since May 2026.
   - Microsoft Entra Agent ID and Conditional Access for agents: Agent 365 GA 1 May 2026, priced at $15 per user per month standalone.
   - Auth0 for AI Agents: GA 19 Nov 2025, including CIBA+RAR async approval.

   Prudent should **consume** these identity sources, not compete with them.
4. **GRC vendors are moving into runtime:**
   - OneTrust CORIE (29 Sep 2026) claims allow, stop or human review at the tool call, plus a record per action.
   - Credo AI Agent Governor (14 Jul 2026) is a research preview whose only live integration is Claude Code.
   - IBM watsonx.governance runtime controls are tied to watsonx Orchestrate.

   So compliance-buyer vendors are reaching the PEP layer, but so far only thinly.
5. **The visible gap.** No product I found combines all of the following as one coherent system:
   - (a) **multi-tenant**, SaaS-embeddable decision-making, offered to *SaaS vendors* to govern agents acting *inside their product* on behalf of *their customers' users*;
   - (b) a full outcome vocabulary beyond allow or deny (step-up, restrict or obligations, require approval with durable resume);
   - (c) **evidence that a third party can verify independently**, binding identity chain + policy version + input + decision + approver + execution outcome;
   - (d) neutrality across the Okta, Microsoft and AWS identity silos and across gateways.

   Each piece exists somewhere. The combination, and the "outcome" half of the evidence, is thin. The coverage table in section 4 shows which pieces each product has.

---

## 2. Category map

- **(a) AI GRC / model-risk documentation:** VerifyWise, Credo AI, Holistic AI, IBM watsonx.governance, OneTrust, Acipta (evidence-centred).
- **(b) Runtime action guardrails / agent firewalls:** Zenity, Snyk (Invariant), Lasso, SentinelOne (Prompt Security), Pillar, Check Point (Lakera), Palo Alto Prisma AIRS, NVIDIA NeMo Guardrails, Guardrails AI (marginal).
- **(c) Authorization and identity platforms adding agent features:** Permit.io, Cerbos, Oso, AuthZed/SpiceDB, Aserto/Topaz, Styra/OPA, Okta/Auth0, Microsoft Entra/Agent 365, AWS AgentCore Policy, Aembit, Astrix (Cisco), Descope, Stytch, WorkOS, Microsoft Agent Governance Toolkit.
- **(d) AI/MCP gateways:** Kong AI Gateway, Cloudflare MCP Portals and AI Gateway, Portkey (now PANW), LiteLLM, Docker MCP Gateway, agentgateway (LF/AAIF).
- **(e) Human-in-the-loop (HITL) approval:** gotoHuman, HumanLayer (pivoted), Auth0 async authorization (CIBA), LangGraph interrupts, Permit Access Request MCP.

---

## 3. Product entries

### (a) GRC / model-risk documentation

**Acipta (acipta.ai)**
- **What it is:** A self-described "agent-based defensibility platform". It is a compliance-*evidence* product, not a runtime authorization product.
  - It claims a "Trust Column" in which every agent verdict is "cryptographically signed at write time", with RFC 3161 timestamps.
  - It claims a "Determinism Ledger" and replay. The FAQ says replay "reproduces what was recorded rather than re-running the original LLM".
  - It claims a "Bounded Autonomy Engine" using capability tokens and OPA bundles, described as "a complement to evidence production, not the headline capability".
  - The "agents" are Acipta's own compliance agents: a claimed 115 agents across 8 suites mapped to SOC 2, HIPAA, GDPR and the EU AI Act. They do **not** govern the customer's agents' API actions.
- **Positioning:** It positions itself as complementary to Zenity: "Zenity at the runtime layer, Acipta at the evidence layer".
- **Company and status:**
  - Operated by Idea Forge Technologies LLC.
  - Founded 2025, per its own page.
  - SOC 2 Type 1 is "planned, not yet issued".
  - Its pages are dated 2026-05-21, "last reviewed" June/July 2026, yet one page says "generally available since December 2026". That is internally inconsistent.
- **Coverage:**
  - EVID: claimed.
  - PDP: thin (OPA).
  - PEP: not evidenced.
  - ID and HITL: not evidenced.
- **Deployment:** SaaS.
- **Pricing:** Starter $99/mo, Team $299, Business $899, Enterprise custom. 15-day trial.
- **Buyer:** CCO, GC, Internal Audit.
- **Confidence:** VENDOR CLAIM throughout. I found no product docs, API reference, code or third-party coverage beyond a Crunchbase stub. It is a small, early vendor with mostly SEO-style content.
- **Relevance:** Its evidence-signing idea overlaps Prudent's EVID pillar. It is **not** a direct competitor for decision or enforcement.
- **Sources:** https://acipta.ai/ai-agent-governance/ (pub. 2026-05-21) · https://acipta.ai/alternatives/acipta-vs-zenity/ · https://acipta.ai/audit-defensible-compliance/

**VerifyWise**
- **What it is:** A source-available AI governance platform covering inventory, risk registers, EU AI Act, ISO 42001 and NIST AI RMF workflows, and policy documents.
- **Licence:** Conflicting listings. Some say AGPL-3.0. The README is reported as BSL 1.1 with dual licensing. **Check the LICENSE file before any reuse.**
- **Coverage:** No runtime PDP, PEP or HITL. Documentation-grade evidence only.
- **Deployment:** Self-host or SaaS.
- **Buyer:** Compliance, AI governance office.
- **Confidence:** INFERRED from directories (openalternative.co, sourcepulse).
- **Relevance:** Not a competitor. A possible *consumer* of Prudent evidence.
- **Sources:** https://openalternative.co/verifywise · https://verifywise.ai/ai-governance-library/open-source-projects/verifywise-platform

**Credo AI**
- **What it is:** An AI governance platform with a use-case and agent registry, policy packs, risk assessments, and the GAIA assistant.
- **Agent Governor:** Announced 14 Jul 2026 as a **Research Preview**.
  - It enforces "at the agent harness", around session start, before and after each tool call, and at session end.
  - It ships curated policies at three postures: permissive, balanced and strict.
  - It can pause for "named-human sign-off".
  - The product page says it has no GA and no production SLA.
  - Third parties say Claude Code is the only live integration.
- **Policy Packs:** Sold to IBM watsonx.governance customers as "Compliance Accelerators".
- **Coverage:**
  - PDP, PEP and HITL: preview, coding-agent only.
  - EVID: governance records.
  - ID: none to speak of.
- **Deployment:** SaaS.
- **Pricing:** Not public.
- **Buyer:** Chief AI or Risk Officer, compliance.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://www.credo.ai/blog/introducing-credo-ai-agent-governor (14 Jul 2026) · https://www.credo.ai/agent-governor

**Holistic AI**
- **What it is:** AI risk assessment, audit, testing and inventory.
- **Analyst placement:** Reported as the sole "Challenger" in the first Gartner Magic Quadrant for AI Governance Platforms (May/June 2026). That comes from a LinkedIn post and is not verified on Gartner.
- **Coverage:** No evidence of a runtime PEP or delegated-identity model.
- **Confidence:** INFERRED.
- **Relevance:** Not a direct competitor.

**IBM watsonx.governance**
- **What it is:** A model and agent inventory, evaluation and monitoring product. It adds "agent monitoring and insights", an agent and tool inventory, and announced "agentic systems guardrails" and red-teaming. Some of those are marked upcoming.
- **Runtime:** Tied to watsonx Orchestrate.
- **Coverage:** Monitoring evidence. Limited PEP outside IBM's own stack.
- **Deployment:** SaaS or Cloud Pak (on-prem).
- **Buyer:** CRO, model-risk teams in large banks.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://www.ibm.com/new/announcements/new-security-metrics-agent-monitoring-and-insights-in-watsonx-governance

**OneTrust AI Governance and CORIE**
- **What it is:** AI discovery and registry (AWS, Azure, GCP, Bedrock, Foundry, Databricks), a policy engine, an "AI Guard SDK" for in-app controls, and "Guardian Agents" for runtime monitoring.
- **CORIE:** Announced 29 Sep 2026.
  - It "enforces those rules at the tool call—allowing an action, stopping it, or flagging it for human review".
  - It is "built to operate … separately from the agents it governs".
  - It records "agent, request, purpose, outcome, and governing policy".
  - The release does not state GA status, pricing, or the enforcement mechanism (SDK, gateway or platform).
- **Analyst placement:** Reported as a Visionary in the 2026 Gartner MQ for AI Governance Platforms.
- **Coverage:**
  - PDP, PEP, HITL and EVID: all claimed.
  - ID: through integrations.
- **Assessment:** This is the **most important GRC-side threat**. OneTrust already sits with privacy and compliance buyers in regulated firms and is reaching downward to the tool call. Its regulatory content (consent, purpose limitation) is a real asset.
- **Confidence:** VENDOR CLAIM. The depth of enforcement is unverified.
- **Sources:** https://www.onetrust.com/news/onetrust-introduces-corie-to-govern-ai-agents-at-machine-speed/ (29 Sep 2026) · https://www.onetrust.com/solutions/ai-governance/runtime-controls/

### (b) Runtime action guardrails / agent firewalls

**Zenity**
- **What it is:** Agent security posture management plus *inline* runtime prevention for Microsoft Copilot Studio (GA Nov 2025), OpenAI AgentKit (Nov 2025) and Microsoft Foundry (GA 17 Mar 2026).
  - Foundry covers data leakage, secrets and jailbreak.
  - "Tool misuse prevention" on Foundry is listed as "coming soon".
- **Coverage:**
  - PEP: inline in the platforms above.
  - PDP: intent and behaviour detection, not authority-based policy.
  - EVID: security telemetry.
  - ID and delegation: weak.
  - HITL: not a focus.
- **Deployment:** SaaS integrating with the agent platforms.
- **Pricing:** Custom.
- **Buyer:** CISO.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://www.businesswire.com/news/home/20260317981139/en/ (17 Mar 2026) · https://zenity.io/blog/product/zenity-brings-inline-prevention-to-microsoft-foundry-and-copilot-studio

**Snyk (Invariant Labs)**
- **What it is:** Invariant brought:
  - Guardrails: a contextual rule engine for agent traces, covering PII, secrets, prompt injection and tool-flow rules.
  - Invariant Gateway: an LLM and agent proxy.
  - MCP-scan: tool-poisoning and "rug pull" detection.
- **Open source:** MCP-scan and the Invariant SDK were published as open source before the acquisition. Their licence going forward is unconfirmed.
- **Coverage:**
  - PDP: content and flow rules, not identity or authority.
  - PEP: proxy.
  - EVID: traces.
- **Buyer:** AppSec, CISO.
- **Confidence:** VERIFIED (acquisition); VENDOR CLAIM (features).
- **Sources:** https://snyk.io/news/snyk-acquires-invariant-labs-to-accelerate-agentic-ai-security-innovation (24 Jun 2025) · https://labs.snyk.io/resources/snyk-labs-invariant-labs

**Lasso Security**
- **What it is:** A GenAI security platform plus an **open-source MCP gateway** (github.com/lasso-security/mcp-gateway, Apr 2025). The gateway is a plugin-based proxy that sanitises and blocks MCP traffic. Lasso partnered with Portkey.
- **Coverage:**
  - PEP: content security.
  - PDP: content-centric, not identity or delegation.
- **Confidence:** VENDOR CLAIM. The repo exists.
- **Sources:** https://www.lasso.security/resources/lasso-releases-first-open-source-security-gateway-for-mcp

**SentinelOne (Prompt Security)**
- **What it is:** An MCP gateway "between AI applications and more than 13,000 known MCP servers", with MCP discovery, risk-based enforcement, injection blocking, malicious-server prevention, and a "searchable audit log of every action". It runs in the Singularity console. The product launched Mar 2026.
- **Coverage:**
  - PEP: yes.
  - PDP: risk-based.
  - EVID: log, not tamper-evident as far as stated.
  - ID and delegation: weak.
- **Buyer:** CISO / SOC.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://sentinelone.com/blog/prompt-security-for-agentic-ai · https://siliconangle.com/2026/03/23/sentinelone-snyk-introduce-new-tools-securing-ai-agents/

**Pillar Security**
- **What it is:** Runtime guardrails ("adaptive", informed by its own red-teaming). It plugs into gateways as a guardrail provider: TrueFoundry, with LLM I/O and MCP pre- and post-invoke hooks, and LiteLLM. It is a founding contributor to the **Agent Control Standard (ACS) v0.1** (public preview, 27 May 2026). ACS defines 16 lifecycle hooks, including `toolCallRequest`, which ask an external "Guardian" before acting, plus OpenTelemetry and OCSF observability definitions.
- **Coverage:**
  - PDP: detection-centric.
  - PEP: through host gateways.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://www.pillar.security/platform/runtime-guardrails · https://www.pillar.security/blog/standardizing-the-control-plane-for-ai-agents-pillars-role-in-acs-v0-1-0 · https://genai.owasp.org/resource/agent-control-standard/
- **Note:** A *different* "Agent Control Specification" (also "ACS", 0.3.1-beta) is vendored in Microsoft's Agent Governance Toolkit. Do not conflate the two.

**Check Point (Lakera)**
- **What it is:** Lakera Guard is a prompt-injection, PII and content firewall for LLM apps and agents. It now anchors Check Point's AI security centre. The acquisition is reported at about $300m.
- **Coverage:** Content PEP and PDP. No authority or delegation model.
- **Confidence:** VERIFIED (acquisition).
- **Sources:** https://www.checkpoint.com/press-releases/check-point-acquires-lakera-to-deliver-end-to-end-ai-security-for-enterprises/

**Palo Alto Networks: Prisma AIRS 3.0 (with Protect AI and Portkey)**
- **What it is:** Prisma AIRS 3.0 launched 23 Mar 2026. It includes:
  - Agent Artifact Scanning.
  - an **AI Agent Gateway**, described as the "control plane for tool calls, model access, and external connections", in *limited preview* at launch.
  - Agent Runtime Security.
  - Agent Identity Security ("governed identity with traceable permissions").
  - Agent Red Teaming and posture management across 12 platforms.
- **Acquisitions:** Portkey was acquired 29 May 2026 and is positioned as the AI Gateway for Prisma AIRS. A Koi Security acquisition was pending.
- **Coverage:** The broadest *security* suite covering ID, PEP and EVID. HITL and delegated-authority depth are unclear.
- **Buyer:** CISO.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://www.paloaltonetworks.com/company/press/2026/palo-alto-networks-secures-agentic-ai-with-prisma-airs-3-0 · https://www.paloaltonetworks.com/blog/2026/03/prisma-airs-3-0/

**NVIDIA NeMo Guardrails**
- **What it is:** An open-source (Apache-2.0) programmable rails library (Colang). Version 0.25.0 is the latest per the release notes.
  - Tool-calling rails validate tool-call requests and results, but only on the *opt-in, experimental* IORails engine. They "do not call tools themselves".
  - It has an experimental OpenAI-compatible gateway with per-tool checks using regex, CEL and Zscaler AI Guard.
- **Coverage:** In-process PDP and PEP for content and arguments. No identity, delegation, approval workflow or evidence model.
- **Confidence:** VERIFIED (docs).
- **Sources:** https://docs.nvidia.com/nemo/guardrails/latest/release-notes.html · https://docs.nvidia.com/nemo/guardrails/configure-guardrails/guardrail-catalog/tool-calling

**Guardrails AI** (*cut as a competitor*)
- **What it is:** Output and structure validation for LLM responses.
- **Status:** Its hub distribution and hosted inference were retired. The `guardrails hub install` cutoff was 25 Aug 2026, and validators moved to PyPI packages. A malicious 0.10.1 release appeared on PyPI on 11 May 2026. A secondary source says Harvey acquired the company in Sep 2026; that is unconfirmed.
- **Why cut:** It validates model output. It does not decide or enforce actions under delegated authority. At most it is a content-check plugin.
- **Source:** https://github.com/guardrails-ai/guardrails

### (c) Authorization and identity platforms adding agent features

**Permit.io: Permit MCP Gateway and Access Request MCP** (*the closest functional match*)
- **What it is:**
  - The gateway is "an enforcement proxy between MCP clients and MCP servers". Each tool call, resource read and prompt is checked for authentication, agent identity, authorization, **trust ceiling**, approval rules and audit.
  - The **delegation model** is explicit:
    - The person approves an agent on a consent screen, choosing a trust level up to the admin's maximum.
    - The effective trust level is the lower of the person's level and the admin's level.
    - Consent records carry a task and an expiry.
    - Only the person can raise the level. Admins can lower or revoke it.
  - Policy covers RBAC, ABAC and ReBAC on Permit's PDP, with OPAL for updates.
  - Grants and revocations apply on the next call. Trust or intent changes can take up to about 60 s to apply, because of a cache.
  - **Approvals:** Per-tool or per-server, through an Approvals queue with email or Slack. Third-party coverage says this is an Enterprise feature.
  - An optional LLM "Guardian" on AWS Bedrock can allow, refuse or hold calls.
  - **Audit:** The decision log records agent, person, tool, server, time and reason.
- **Deployment:** Hosted (`agent.security` subdomain), customer VPC data plane, or fully air-gapped.
- **Open source:** OPAL and some SDKs are open source. The gateway's licence is not stated.
- **Documented limits:** It does not inspect what upstream servers do and does not classify returned data. EVID is a log, not stated to be tamper-evident.
- **Coverage:** ID ✓, PDP ✓, PEP ✓ (MCP only), HITL ✓, EVID partial.
- **Assessment:** This is the most direct competitor to Prudent's core loop. Its gaps relative to Prudent are:
  - it is MCP-only, not REST, webhook or SaaS-adapter;
  - it is centred on a single admin organisation, so it is not obviously a multi-tenant *platform* that SaaS vendors embed for their own customers;
  - its evidence is not stated to be independently verifiable or bound to outcomes;
  - its outcome vocabulary is essentially allow, deny or hold.
- **Confidence:** VERIFIED (docs).
- **Sources:** https://docs.permit.io/permit-mcp-gateway/overview (©2026) · https://docs.permit.io/ai-security/access-request-mcp/overview · launch: https://www.businesswire.com/news/home/20260325454395/en (25 Mar 2026)

**Cerbos**
- **What it is:** An open-source **PDP** (Apache-2.0) plus Cerbos Hub, a managed policy administration plane. It has PEP integrations for FastMCP (`cerbos-fastmcp`) and agentgateway ext_authz. Decision logs record principal, resource, policy and result, alongside the policy version.
- **Coverage:**
  - PDP: strong.
  - PEP: through partners.
  - EVID: decision logs.
  - ID: consumes JWTs.
  - HITL: none.
- **Buyer:** Platform engineering.
- **Confidence:** VERIFIED (OSS licence); VENDOR CLAIM (integrations).
- **Relevance:** A candidate *embedded component*, not a full competitor.
- **Sources:** https://www.cerbos.dev/blog/governing-ai-agents-at-the-gateway-with-cerbos-and-agentgateway · https://cerbos.dev/blog/mcp-authorization

**Oso**
- **What it is:** Oso Cloud (authorization as a service using the Polar language) and "Oso for Agents", which claims discovery, monitoring and controls for agents across browsers, terminals and enterprise. "Oso for Coding Agents" (Mar 2026) is reported as early alpha.
- **6 Oct 2026:** The Oso team joined Temporal. The goal is identity propagation, policy enforcement that survives tool calls, and "approvals and rejections that survive crashes and retries" inside durable execution. A secondary source says Oso Cloud went to a buyer named "Tiny"; that is not confirmed.
- **Confidence:** VERIFIED (the Temporal blog). Oso's site could not be fetched.
- **Signal:** Durable-execution vendors see authorization and approvals as part of the *runtime*. Expect Temporal to ship native agent authorization.
- **Sources:** https://temporal.io/blog/oso-security-joins-temporal-accelerate-ai-agent-security (6 Oct 2026)

**AuthZed / SpiceDB**
- **What it is:** A Zanzibar-style ReBAC engine (open-source SpiceDB plus AuthZed Cloud and Dedicated).
  - The "Agentic AI Authorization Model" (Jun 2025) ties agent permissions to the user the agent acts for.
  - It ships RAG pre-filtering, `langchain-spicedb` (Mar 2026), and open-source SpiceBox for coding agents.
- **Coverage:** PDP for data and relationship authorization. No PEP product, HITL or evidence.
- **Confidence:** VENDOR CLAIM.
- **Relevance:** A component.
- **Sources:** https://authzed.com/blog/authzed-announces-support-for-ai-by-providing-permissions-aware-ai · https://authzed.com/blog/build-production-grade-agentic-rag-authzed-cloud

**Aserto / Topaz** (*cut as a vendor*)
- **Status:** The company ceased operations (blog post dated Apr 2025, "The final chapter for Aserto"). The open-source Topaz authorizer continues through its maintainers.
- **Why still relevant:** Aserto's CEO, Omri Gazitt, is editor of OpenID AuthZEN.
- **Source:** https://www.aserto.com/blog/the-final-chapter-for-aserto

**Styra / OPA** (*cut as a vendor*)
- **Status:** In Aug 2025 Apple hired the OPA maintainers and several Styra staff. Secondary sources describe it as an acqui-hire. OPA remains a CNCF Graduated project. Enterprise OPA's future is unclear.
- **Why still relevant:** OPA is a policy *engine* candidate for Prudent.
- **Source:** https://cloudnativenow.com/features/apple-buys-styra-brains-opa-remains-open/

**Okta: Agent SSO, Okta for AI Agents, Cross App Access**
- **Agent SSO:** GA, announced 24 Aug 2026, and included in core Okta SSO at no extra cost. It registers XAA-capable agents in Universal Directory and issues short-lived tokens.
- **XAA:** Okta calls XAA "formally incorporated as the official Enterprise-Managed Authorization extension for the Model Context Protocol". XAA is built on the IETF draft `draft-ietf-oauth-identity-assertion-authz-grant` (ID-JAG). Draft-06 is dated Oct 2026 and is still an Internet-Draft. Ecosystem: Anthropic, Asana, Atlassian, Slack, Notion, Linear, Figma, Glean, Supabase and others.
- **Okta for AI Agents:** A paid product, GA since May 2026. It covers:
  - discovery of shadow agents;
  - registry and lifecycle;
  - "advanced authorization";
  - access certification;
  - approval workflows and a kill switch.

  A "Core" edition is GA for FedRAMP and HIPAA environments.
- **Coverage:** ID ✓✓, coarse PDP (scopes, access policy), PEP at token issuance only, HITL (access workflows), EVID through system log.
- **Assessment:** Not per-action, parameter-aware decisions at execution time.
- **Confidence:** VENDOR CLAIM (press); VERIFIED for ID-JAG (IETF).
- **Sources:**
  - https://okta.com/newsroom/press-releases/okta-brings-first-class-identity-to-ai-agents-with-agent-sso/ (24 Aug 2026)
  - https://datatracker.ietf.org/doc/draft-ietf-oauth-identity-assertion-authz-grant
  - https://www.okta.com/newsroom/press-releases/okta-for-ai-agents-core-brings-lifecycle-governance-to-regulated-environments/

**Auth0 for AI Agents**
- **Status:** GA 19 Nov 2025. Four features:
  - User Authentication.
  - Token Vault: brokered third-party tokens, built on RFC 8693 token exchange.
  - **Asynchronous Authorization:** CIBA plus Rich Authorization Requests, with Guardian push by default and email as a paid add-on.
  - FGA for RAG.
- **Coverage:**
  - ID and delegation ✓.
  - HITL ✓. CIBA+RAR is a *standards-based* async approval bound to a specific transaction description.
  - PDP: FGA, for data.
  - PEP: the developer calls it.
  - EVID: logs.
- **Buyer:** App developers (B2C and B2B).
- **Confidence:** VERIFIED (docs).
- **Relevance:** Prudent should *use* CIBA+RAR as an approval channel, not reinvent it.
- **Sources:** https://auth0.com/blog/auth0-for-ai-agents-generally-available/ · https://auth0.com/ai/docs/intro/asynchronous-authorization

**Microsoft Entra Agent ID, Conditional Access for agents, and Agent 365**
- **Agent ID and Conditional Access:**
  - Agent identities are first-class in Entra.
  - Conditional Access evaluates "when Microsoft Entra ID issues or refreshes an access token". On-behalf-of flows target the *user*, and autonomous agents target the agent identity.
  - Example policy: block agents when Entra ID Protection sees medium or high risk.
  - Requires Entra P1/P2, and an Agent 365 licence ("coming soon for enforcement").
- **Agent 365:** GA 1 May 2026. It is a registry and control plane for Microsoft and third-party agents: install, block, delete, owner assignment. Sync with Bedrock and Google is in preview. Priced at $15 per user per month or within M365 E7.
- **Coverage:** ID ✓✓, PDP and PEP at token issuance, EVID through Entra logs, HITL limited.
- **Assessment:** Like Okta, this is **token-time, not action-time**. It is also deliberately an agent *management* product, which is the area Prudent excludes.
- **Confidence:** VERIFIED (Learn docs) for Conditional Access; VENDOR CLAIM for Agent 365.
- **Sources:**
  - https://learn.microsoft.com/en-us/entra/identity/conditional-access/agent-id
  - https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-on-behalf-of-agents
  - https://microsoft.com/en-us/security/blog/2026/05/01/microsoft-agent-365-now-generally-available-expands-capabilities-and-integrations (1 May 2026)

**Microsoft Agent Governance Toolkit (AGT)** (*open source; a strong reference design and a possible competitor at zero price*)
- **Released:** 2 Apr 2026, MIT licence.
- **Components:**
  - **Agent OS:** A stateless policy engine "intercepts every agent's action before execution", claimed at under 0.1 ms p99. Policies in YAML, OPA Rego or Cedar.
  - **Agent Mesh:** DIDs with Ed25519 identity, and an inter-agent trust protocol with trust scores.
  - Approval workflows with quorum logic, and a kill switch.
  - **Agent Compliance:** Evidence collection mapped to the EU AI Act, HIPAA, SOC 2 and the OWASP Agentic Top 10.
  - A search summary also described a "tamper-evident Merkle-chained" audit trail. The launch post I fetched did not describe a dedicated audit log, so treat that claim as unconfirmed.
- **Integrations:** LangChain, CrewAI, Google ADK, MS Agent Framework, OpenAI Agents SDK, LangGraph, Haystack, PydanticAI, Dify and LlamaIndex. It also deploys as an AKS sidecar or as Foundry middleware.
- **Governance:** Microsoft intends to move it to a foundation.
- **Coverage:** In-process PDP and PEP, ID, HITL and EVID. All five, at **library** level, in the agent's own process.
- **Assessment:** It runs inside the agent framework. It is not a neutral, tenant-isolated, SaaS-side decision service.
- **Confidence:** VERIFIED (official blog); VENDOR CLAIM (performance).
- **Sources:** https://opensource.microsoft.com/blog/2026/04/02/introducing-the-agent-governance-toolkit/

**AWS: Bedrock AgentCore Policy**
- **Status:** GA 3 Mar 2026, in 13 regions. Preview was Dec 2025.
- **How it works:**
  - **Cedar** policies are attached to an AgentCore Gateway and evaluated at the gateway endpoint.
  - It can run in enforce mode or log-only mode.
  - It is default-deny once associated.
  - The Cedar schema is generated automatically from the gateway's MCP tool manifest.
  - Policies can be written from natural language.
  - Lambda interceptors are available.
- **Coverage:** ID (AgentCore Identity), PDP ✓, PEP ✓ at the gateway, EVID through CloudWatch and CloudTrail. HITL is not native.
- **Assessment:** AWS-only.
- **Confidence:** VERIFIED (AWS docs and What's New).
- **Sources:**
  - https://aws.amazon.com/about-aws/whats-new/2026/03/policy-amazon-bedrock-agentcore-generally-available
  - https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/policy.html
  - https://aws.amazon.com/blogs/security/why-policy-in-amazon-bedrock-agentcore-chose-cedar-for-securing-agentic-workflows/

**Aembit: IAM for Agentic AI**
- **Status:** Launched 30 Oct 2025.
- **How it works:**
  - **"Blended identity"** evaluates the agent and its human together in one policy decision.
  - An MCP Identity Gateway, deployed as a Linux VM in the customer's environment, evaluates policy before each tool call. Inputs: resource, parameters, time, geo, risk.
  - Just-in-time, per-user scoped credentials, so there are no standing secrets.
  - Netskope partnership.
- **Coverage:** ID ✓✓, PDP and PEP ✓ (MCP), EVID through logs. HITL is not evident.
- **Buyer:** Security and IAM, for workload identity.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://aembit.io/blog/aembit-iam-for-agentic-ai-is-now-generally-available/ · https://www.globenewswire.com/news-release/2025/10/30/3177383/0/en/aembit-introduces-identity-and-access-management-for-agentic-ai.html

**Astrix Security (Cisco)**
- **What it is:**
  - Non-human identity discovery and posture.
  - Agent Control Plane (Sep 2025), issuing short-lived, scoped, just-in-time credentials.
  - "Agent Policies" real-time engine (RSA, Mar 2026).
- **Ownership:** Acquired by Cisco, with completion noted 29 Jun 2026. Being folded into Cisco Identity Intelligence.
- **Coverage:** ID ✓, discovery, some PDP.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://blogs.cisco.com/news/cisco-announces-intent-to-acquire-astrix-security · https://www.helpnetsecurity.com/2026/03/23/astrix-security-ai-agent-security-platform-expansion/

**Descope, Stytch and WorkOS** (*developer customer-identity (CIAM) vendors; MCP authorization-server plumbing*)
- **Descope:** "Agentic Identity Hub" covering inbound and outbound apps, MCP auth SDKs, OAuth 2.1, Dynamic Client Registration (DCR) and Client ID Metadata Documents (CIMD), consent, and per-tool scopes.
- **Stytch:** Connected Apps acts as an OAuth authorization server for remote MCP servers, using DCR.
- **WorkOS:** AuthKit MCP auth, CIMD, and "Agent Registration". FGA for agents was not confirmed.
- **Coverage:** ID and delegation via OAuth only. They issue tokens but do not decide per action.
- **Confidence:** VENDOR CLAIM.
- **Relevance:** **Complementary**: these are identity sources Prudent would accept.
- **Sources:** https://docs.descope.com/mcp · https://stytch.com/docs/connected-apps/guides/mcp-auth-overview.md

### (d) AI / MCP gateways

**Kong AI Gateway**
- **What it is:**
  - **MCP Tool ACLs** arrived in 3.13 (Jan 2026). A default ACL plus per-tool overrides apply to *both* tool listing and tool invocation, using consumers and consumer groups, plus CEL expressions (for example, require group *and* specific agent).
  - The AI MCP OAuth2 plugin makes Kong the resource server, with claim-to-consumer mapping.
  - Both plugins are Enterprise-only.
- **Security history:** The 2026 changelogs include an ACL bypass in listener mode (`tools/list` exposed denied tools) and a JWT vulnerability fixed in 3.16. This evidences how hard correct PEPs are.
- **Coverage:** PEP ✓, coarse PDP. No HITL. Gateway logs only.
- **OPA:** I found no Kong-native OPA plugin for MCP.
- **Confidence:** VERIFIED (Kong developer docs).
- **Sources:** https://developer.konghq.com/ai-gateway/mcp-servers/access-control/ · https://developer.konghq.com/plugins/ai-mcp-proxy/changelog/

**Cloudflare: MCP Server Portals, AI Gateway, Access**
- **MCP Server Portals:** GA 24 Sep 2026. Access policies decide which servers a user sees and who can reach the portal. Includes Gateway HTTP logging and DLP, service tokens for autonomous agents, and "Code Mode" policies.
- **WriteGuard:** Private beta, for fine-grained per-server write controls.
- **AI Gateway:** LLM traffic control (keys, cost, retention). I found no documented portal-to-AI-Gateway policy coupling.
- **Coverage:** ID through Access, PEP at the edge, coarse PDP, EVID through logs. No HITL.
- **Confidence:** VERIFIED (changelog).
- **Sources:** https://developers.cloudflare.com/changelog/post/2026-09-24-mcp-portals-ga/ · https://blog.cloudflare.com/mcp-portal-writeguard-private-beta/

**Portkey (now Palo Alto Networks)**
- **What it is:** An LLM gateway. Its MCP Gateway (21 Jan 2026) adds OAuth, RBAC, a registry and credential brokering. It is now the gateway inside Prisma AIRS; acquisition completed 29 May 2026.
- **Coverage:** PEP and coarse PDP.
- **Confidence:** INFERRED, from secondary and competitor sources.
- **Sources:** https://zuplo.com/blog/mcp-gateway-after-the-portkey-acquisition · https://www.paloaltonetworks.com/blog/2026/05/securing-and-governing-ai-agents-at-scale-through-a-unified-ai-gateway

**LiteLLM**
- **What it is:** An open-source LLM proxy.
  - **MCP permission management** per key, team or organisation, with a per-server `mcp_tool_permissions` dict. Tool listing is filtered.
  - **Default: all authenticated callers can call all tools.**
  - `pre_mcp_call` guardrail hooks can block or mask, with a `raise` mode that returns HTTP 400.
  - An `mcp_jwt_signer` re-issues gateway-scoped JWTs.
  - A Microsoft Agent 365/Defender guardrail is available.
  - A client allowlist.
- **Coverage:** PEP ✓, coarse PDP. No HITL. Logs.
- **Confidence:** VENDOR CLAIM. These details came from search snippets of docs.litellm.ai; I did not fetch the pages.
- **Sources:** https://docs.litellm.ai/docs/mcp_control · https://docs.litellm.ai/docs/mcp_guardrail

**Docker MCP Gateway**
- **What it is:**
  - An open-source gateway (github.com/docker/mcp-gateway) with *interceptors* (exec or container) for signature verification, call logging and secret blocking.
  - A separate, **invite-only** Docker AI Governance feature evaluates organisation **Cedar** MCP policies. Without one, "permits all MCP activity".
- **Coverage:** PEP ✓, PDP (Cedar, invite-only). No HITL.
- **Confidence:** VERIFIED (Docker docs) for Cedar policy; VENDOR CLAIM for interceptors.
- **Sources:** https://docs.docker.com/ai/governance/reference/mcp-policy/ · https://www.docker.com/blog/docker-mcp-gateway-secure-infrastructure-for-agentic-ai/

**agentgateway (Linux Foundation / Agentic AI Foundation)**
- **What it is:** An open-source Rust data plane for MCP, A2A, LLM, HTTP and gRPC traffic. Originated at Solo.io; now hosted by the LF's Agentic AI Foundation.
  - MCP authorization in **CEL** over tool name, target and arguments, for example `mcp.tool.name == "fetch" && mcp.tool.arguments.url.startsWith(...)`.
  - ext_authz to an external PDP such as Cerbos.
- **Security note:** Before v1.4.0 there was a session-reuse flaw: a session could be reused across backends.
- **Coverage:** PEP ✓, PDP (CEL or external). No HITL or EVID model.
- **Assessment:** This is the **most plausible open-source PEP to integrate with** rather than build.
- **Confidence:** VERIFIED (docs).
- **Sources:** https://agentgateway.dev/docs/mcp/mcp-authz/ · https://aaif.io/blog/agentgateway-joins-aaif-as-an-open-gateway-for-agentic-ai-infrastructure

### (e) Human-in-the-loop approval

**gotoHuman**
- **What it is:** A web app and API where agents create review requests. Integrations: n8n, Make, LangGraph, MCP, Slack, email and Teams. Has a review inbox and routing.
- **Pricing:** Free tier. Team plan about $79/mo, per a directory checked Nov 2026.
- **Coverage:** HITL ✓ only. No authority model, PDP or tamper-evident evidence.
- **Confidence:** VENDOR CLAIM.
- **Sources:** https://docs.gotohuman.com/ · https://pypi.org/project/gotohuman

**HumanLayer** (*cut*)
- **What it was:** The original SDK offered `@require_approval`, `human_as_tool`, and Slack and email channels.
- **Status:** A competitor's page (July 2026) says the classic SDK is deprecated and the company pivoted to a coding-agent IDE and orchestration product.
- **Why cut:** It is no longer an approval-infrastructure vendor.
- **Confidence:** INFERRED.
- **Source:** https://ycombinator.com/companies/humanlayer

**Auth0 Asynchronous Authorization (CIBA + RAR):** See the Auth0 entry above. It is the only **standards-based** transactional approval found.

**LangGraph interrupts**
- **What it is:** `interrupt()` inside a tool pauses the graph. It needs a durable **checkpointer** and a thread ID. Resume with `Command(resume=…)`.
- **Assessment:** A framework *mechanism*: no approver identity, policy or evidence. A good **integration target**: Prudent returns `require_approval`, and the framework pauses.
- **Confidence:** VERIFIED (docs).
- **Source:** https://docs.langchain.com/oss/python/langgraph/interrupts

**Permit Access Request MCP:** An agent *requests* access and a human approves through Permit Elements. **Temporal (after Oso)** has signalled "approvals … that survive crashes and retries".

### Standards worth tracking (not products)

- **OpenID AuthZEN Authorization API 1.0.** Approved as a Final Specification on 12 Jan 2026. It is a vendor-neutral PEP→PDP evaluation API. **A strong candidate for Prudent's external decision API**, because it lowers the embedding cost for SaaS vendors. Source: https://openid.net/specs/authorization-api-1_0-final.html
- **IETF ID-JAG and XAA.** Cross-domain delegated access brokered by the enterprise IdP. Source: https://datatracker.ietf.org/doc/draft-ietf-oauth-identity-assertion-authz-grant
- **Agent Control Standard v0.1.** OWASP GenAI-linked, public preview. Defines hooks and a "Guardian" decision with OpenTelemetry and OCSF telemetry. Prudent could act as an ACS Guardian.

---

## 4. Capability coverage table

Legend: ●● strong, documented · ● present · ◐ partial or preview · ○ absent or not evidenced. "Embed" means a SaaS vendor could embed it as a multi-tenant decision service for its own customers.

| Product | Category | ID & delegation | PDP | PEP | HITL | EVID | OSS | Embed | Confidence |
|---|---|---|---|---|---|---|---|---|---|
| Permit MCP Gateway | c | ●● (trust ceiling, consent expiry) | ●● | ● (MCP only) | ● (Ent.) | ● log | ◐ (OPAL) | ◐ | VERIFIED |
| AWS AgentCore Policy | c | ● | ●● Cedar | ● (AgentCore GW) | ○ | ● CloudTrail | ○ | ○ (AWS) | VERIFIED |
| MS Agent Gov. Toolkit | c (lib) | ● DID | ●● | ● in-process | ● quorum | ◐ (claimed Merkle) | ● MIT | ◐ | VERIFIED/CLAIM |
| Okta Agent SSO / for AI Agents | c | ●● XAA | ◐ token-time | ◐ token-time | ◐ access flows | ● | ○ | ○ | CLAIM |
| Entra Agent ID / Agent 365 | c | ●● | ◐ token-time | ◐ token-time | ○ | ● | ○ | ○ | VERIFIED |
| Auth0 for AI Agents | c | ●● Token Vault | ◐ FGA | ○ (dev-called) | ●● CIBA+RAR | ● | ○ | ● (CIAM) | VERIFIED |
| Aembit | c | ●● blended | ● | ● (MCP GW) | ○ | ● | ○ | ○ | CLAIM |
| Astrix (Cisco) | c | ● NHI | ◐ | ◐ | ○ | ● | ○ | ○ | CLAIM |
| Cerbos | c | ◐ (consumes) | ●● | ◐ (via partners) | ○ | ● | ● Apache-2 | ● | VERIFIED |
| AuthZed/SpiceDB | c | ◐ | ●● ReBAC | ○ | ○ | ○ | ● | ● | CLAIM |
| Oso (→Temporal) | c | ◐ | ●● | ◐ | ◐ (planned) | ◐ | ◐ | ● | VERIFIED (news) |
| Descope/Stytch/WorkOS | c | ● OAuth | ○ | ○ | ○ | ◐ | ○ | ● | CLAIM |
| Kong AI Gateway | d | ● OAuth→consumer | ◐ ACL/CEL | ●● | ○ | ◐ | ◐ | ○ | VERIFIED |
| Cloudflare MCP Portals | d | ● Access | ◐ | ●● edge | ○ | ◐ | ○ | ○ | VERIFIED |
| agentgateway | d | ◐ JWT | ◐ CEL / ext | ●● | ○ | ◐ | ● | ◐ | VERIFIED |
| LiteLLM | d | ◐ keys | ◐ | ● | ○ | ◐ | ● | ○ | CLAIM |
| Docker MCP Gateway | d | ◐ | ◐ Cedar (invite) | ● | ○ | ◐ | ● (gateway) | ○ | VERIFIED |
| Portkey (PANW) | d | ● | ◐ | ● | ○ | ◐ | ◐ | ○ | INFERRED |
| Zenity | b | ◐ | ◐ intent | ● inline (MS/OpenAI) | ○ | ● | ○ | ○ | CLAIM |
| Prisma AIRS 3.0 | b | ● | ◐ | ◐ (GW preview) | ○ | ● | ○ | ○ | CLAIM |
| SentinelOne Prompt | b | ◐ | ◐ risk | ● MCP GW | ○ | ● | ○ | ○ | CLAIM |
| Snyk/Invariant | b | ○ | ◐ content/flow | ● proxy | ○ | ● traces | ◐ | ○ | CLAIM |
| Lakera (Check Point) | b | ○ | ◐ content | ● | ○ | ◐ | ○ | ◐ | VERIFIED (M&A) |
| Lasso / Pillar | b | ○ | ◐ content | ● | ○ | ◐ | ◐ (Lasso GW) | ○ | CLAIM |
| NeMo Guardrails | b | ○ | ◐ rails | ◐ experimental | ○ | ○ | ● | ◐ | VERIFIED |
| OneTrust CORIE | a | ◐ | ● | ◐ (mechanism unstated) | ● | ● | ○ | ○ | CLAIM |
| Credo AI Agent Governor | a | ○ | ● | ◐ preview (Claude Code) | ● | ● | ○ | ○ | CLAIM |
| IBM watsonx.gov | a | ○ | ◐ | ◐ (Orchestrate) | ○ | ● | ○ | ○ | CLAIM |
| Acipta | a | ○ | ◐ OPA | ○ | ○ | ● (signed, claimed) | ○ | ○ | CLAIM |
| VerifyWise / Holistic | a | ○ | ○ | ○ | ○ | ◐ docs | ◐ | ○ | INFERRED |
| gotoHuman | e | ○ | ○ | ○ | ●● | ◐ | ○ | ◐ | CLAIM |
| LangGraph interrupts | e | ○ | ○ | ◐ mechanism | ● mechanism | ○ | ● | n/a | VERIFIED |

**Reading the table:**
- Nobody has ●● in all five columns.
- Permit, Microsoft AGT and AWS AgentCore come closest.
- Their limits are, respectively:
  - Permit: MCP-only, with log-grade evidence.
  - Microsoft AGT: an in-process library inside the agent.
  - AWS AgentCore: single-cloud.

---

## 5. Observed market gaps (INFERRED unless noted)

1. **Action-time decisions for the *SaaS-side* resource owner.**
   - IdPs (Okta, Entra) decide at token issuance.
   - Gateways decide per tool, mostly on identity and tool name.
   - Security vendors decide on content and intent.

   Few products let the *SaaS application that owns the resource* get a per-action, parameter-aware decision. Examples: "transfer ₦2m from account X on behalf of user U by agent A under mandate M, in production". It must consider limits, sensitivity and delegated mandate, and be returned through a standard API. AuthZEN 1.0 exists, but no agent-focused vendor leads with it.
2. **A rich outcome vocabulary with obligations.**
   - Most products return allow, deny, and sometimes hold.
   - Few return any of the following:
     - `require_step_up`, re-authenticating the human through CIBA or WebAuthn;
     - `restrict`, such as downgrading the amount, redacting fields or forcing read-only;
     - obligations the PEP must fulfil and attest to.
   - Auth0 CIBA+RAR covers step-up approval, but it is not tied to a policy engine.
3. **Approval as a durable, policy-bound state machine.**
   - Today's HITL is either a framework pause (LangGraph), a standalone inbox (gotoHuman), or a gateway queue (Permit, Enterprise tier).
   - None binds all of the following together:
     - the approval to the exact request hash;
     - the approver's authority (separation of duties, quorum);
     - an expiry;
     - the policy version.
   - Microsoft AGT's quorum and Temporal's planned durable approvals are the nearest.
4. **Evidence that a third party can verify, and that covers the *outcome*.**
   - Logs are ubiquitous.
   - Tamper-evident or signed records are claimed only by Acipta, whose evidence covers *its own* verdicts, and possibly by Microsoft AGT (a Merkle-chained audit trail, unconfirmed).
   - Nobody clearly links decision → enforcement acknowledgement → execution outcome → approver, in a form an external auditor or regulator can check without trusting the vendor's database.
5. **Neutral, cross-silo identity normalisation.** Each hyperscaler or IdP governs its own agents: Agent 365 for Microsoft, AgentCore for AWS, Okta for XAA-capable agents. A multi-SaaS enterprise or a SaaS vendor serving many enterprises needs one actor model across Entra, Okta, Auth0, SPIFFE and API keys.
6. **Non-MCP enforcement points.** The gateway wave is MCP-centric. Many real agent actions go through ordinary REST APIs, webhooks, RPA, or SaaS-native automations. Adapters and middleware for those are thin.
7. **Multi-tenant, embeddable delivery.**
   - Most agent-security products govern *the buyer's own* agents.
   - Few are designed so a SaaS vendor can offer each of *its* customer tenants its own policy, approvers and evidence, with isolation guarantees.
   - Permit and Cerbos come closest, being authorization-as-a-service.

---

## 6. Where Prudent could credibly differentiate

These are recommendations, not verified facts.

1. **Be the decision-and-evidence layer, not another gateway or IdP.**
   - Accept identity from Okta/XAA, Entra, Auth0, SPIFFE and API keys.
   - Expose an **AuthZEN-compatible** evaluation API, extended with agent-delegation fields.
   - Enforce through *thin* PEPs:
     - an agentgateway or Kong ext-authz adapter;
     - SDK middleware for REST services;
     - framework hooks for LangGraph, OpenAI Agents and MCP;
     - possibly an ACS Guardian endpoint.

   This turns the gateway vendors into distribution, not competition.
2. **A delegated-authority model as a first-class object (a "mandate"):** principal → agent → scope → limits → validity → revocation. Evaluate it per action with parameters such as amount, counterparty and data class. Permit's trust ceiling is the closest prior art; Prudent's should be richer, with transactional limits and cumulative counters.
3. **A full outcome vocabulary:** permit, deny, require_approval, require_step_up, restrict(+obligations). Every decision carries the policy version and a decision ID that the PEP must echo back on completion.
4. **Approval as a durable workflow bound to a request hash,** with approver-authority checks, separation of duties and expiry. Delivered over CIBA+RAR, Slack or Teams, and email, with the evidence carrying the approver's identity assurance.
5. **Independently verifiable evidence:**
   - hash-chained, signed records;
   - external timestamps (RFC 3161), or anchoring to a transparency log;
   - a verifier CLI;
   - coverage of decision, enforcement acknowledgement and outcome.

   This differentiates against "audit log" claims everywhere else, and it is what regulators in financial services ask for.
6. **Multi-tenant by construction,** so a SaaS vendor can embed it for its customers. Per-tenant policy, keys, evidence stores and data residency.
7. **Financial services first,** where limits, mandates, four-eyes approval and evidence are already regulatory norms. Then generalise.

---

## 7. Unresolved commercial assumptions (need validation before build)

1. **Will SaaS vendors call an external decision point on their hot path?** Latency, availability and liability concerns are real.
   - Counter-evidence: AuthZEN's existence and Cerbos's and Permit's traction.
   - Risk: vendors may prefer an embedded library such as Microsoft AGT or Cerbos running locally.
   - *Test:* interview five or more SaaS platform teams about p99 budgets and failure mode (fail-closed versus fail-open per action class).
2. **Who is the buyer?**
   - The CISO buys from PANW, SentinelOne, Zenity and Check Point.
   - Platform engineering buys from Kong, Cloudflare, Cerbos and Permit.
   - Compliance buys from OneTrust, Credo and IBM.
   - Prudent's evidence pitch points at compliance and risk. Its decision API points at platform engineering. One primary buyer must be picked for the pilot.
3. **Build-versus-buy against the majors.** Okta Agent SSO is free in core SSO. Microsoft bundles Agent 365 in E7. AWS AgentCore Policy is pay-as-you-go. For enterprises standardised on one of them, "good enough" may win. Prudent's case depends on (a) cross-silo neutrality, (b) action-time authority with limits and (c) verifiable evidence mattering *enough* to pay for.
4. **Open-source pressure.** Microsoft AGT (MIT), agentgateway, Cerbos, OPA and Cedar are free. The commercial value must sit in managed multi-tenancy, evidence assurance, approval operations and integrations, not the policy engine.
5. **Acquisition-driven churn.** Many potential partners or competitors changed ownership in 2025–26. Partnering bets (for example, on Portkey or Oso) carry roadmap risk.
6. **Standards timing.** XAA/ID-JAG is still an Internet-Draft. ACS is v0.1. MCP authorization keeps evolving. Building tightly to any of them risks rework. AuthZEN 1.0 Final is the most stable anchor.
7. **Whether "tamper-evident evidence" is a purchase driver or a checkbox.** It needs validation with financial-services risk and audit functions and regulators in the target markets. Nigeria and CBN are assumed first; that is unvalidated.
8. **Liability.** If Prudent returns "permit" and the action causes loss, who bears it? The contract position affects pricing and design: evidence must show what Prudent knew at decision time.

---

## 8. What was not verified / open items

- I did not fetch Oso's site (the fetch was blocked), Kong pricing, Permit pricing, Zenity docs, the Lasso repo, or the Docker interceptor docs.
- Unconfirmed claims, all from secondary sources:
  - the Gartner MQ placements;
  - the Harvey–Guardrails AI acquisition;
  - the Tiny–Oso Cloud sale;
  - the Portkey deal value ($140m versus "$700M-class").
- Microsoft AGT's "Merkle-chained" audit trail appeared only in a search summary. The launch post I fetched does not describe it. Check the repo.
- Acipta's "GA since December 2026" contradicts its own page dates. I found no API docs.
- VerifyWise's licence (BSL 1.1 versus AGPL-3.0) is unconfirmed. Read the LICENSE file before considering any reuse.
- Not researched: Google Cloud (Vertex AI Agent Engine / Agent Gateway; a Google codelab "Agent Gateway egress to external MCP" was seen in results), Salesforce Agentforce trust layer, ServiceNow AI Control Tower, WitnessAI, Noma, Airia, TrueFoundry and Zuplo. These are worth a follow-up pass, especially Google and the SaaS-native trust layers (Salesforce, ServiceNow), which embody the "SaaS vendor governs agents inside its own product" pattern.
