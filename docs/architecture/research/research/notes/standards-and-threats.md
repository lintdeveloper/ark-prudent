# Prudent — Standards, Frameworks and Threat Guidance (research notes)

**Compiled:** 24 December 2026 · **Status:** research input for architecture, not legal advice · **Scope:** what a runtime governance / policy decision / enforcement / human-oversight / evidence platform can help an organisation evidence, and what it cannot.

## Confidence markers

| Marker | Meaning |
|---|---|
| **VERIFIED** | Read in a primary source during this session (nist.gov / nccoe.nist.gov / modelcontextprotocol.io / genai.owasp.org / owasp.org), quoted or closely paraphrased. |
| **VERIFIED-MIRROR** | Read in a faithful mirror of a primary legal text (artificialintelligenceact.eu reproduces the Official Journal text), with EUR-Lex reference given but EUR-Lex itself not reachable this session. |
| **SECONDARY** | From law-firm, vendor or press summaries; not confirmed against the primary text. |
| **RECALLED** | Long-standing, widely cited text I did not re-fetch this session (e.g. HIPAA section numbers). Treat as high-confidence but re-check before citing in a customer-facing document. |
| **CONCLUSION** | My inference / design mapping, not a claim made by the source. |

Clause numbers are given only where seen in a source; where not, the note says so.

---

## 1. NIST

### 1.1 AI RMF 1.0 (NIST AI 100-1) and its successor draft

- **AI RMF 1.0**, NIST AI 100-1, published 26 January 2023. Four functions: **Govern, Map, Measure, Manage**. — VERIFIED (nist.gov AI RMF page; date from the linked news item).
- **Draft successor, "Super Intelligence Risk Management Framework 2.0 (SI RMF 2.0)"**, initial public draft released **9 December 2026**, comments due **8 February 2027**; described by NIST as "the first update to the 2023 AI RMF" and a response to the July 2025 AI Action Plan. NIST says it will revise the Playbook, Roadmap and Crosswalk after the final version. — VERIFIED (nist.gov AI RMF page, read 24 Dec 2026). The draft appears to be NIST SP 2400-101 ipd (SECONDARY — URL seen in search, document not opened). Secondary sources report it keeps the four functions and the 72 subcategories (SECONDARY). Note: NIST web pages now use "SI" in several places where "AI" was used (also seen in the NCCoE project and "Cyber SI Profile" page titles); the documents themselves still say AI. **Architectural consequence (CONCLUSION):** cite subcategory IDs only against 1.0 for now, and keep the mapping table data-driven so it can be re-pointed when the 2.0 final lands.

### 1.2 Generative AI Profile (NIST AI 600-1)

- Published July 2024 as a cross-sectoral profile of AI RMF 1.0 for generative AI. — RECALLED (the nist.gov RMF page references a generative profile on the resource centre but did not show the date this session).
- Relevant risk themes for Prudent (RECALLED; do not cite numbered actions without re-checking): information security (including prompt injection and data poisoning), value-chain / third-party component integration, and the profile's suggested actions on incident disclosure, provenance and human-AI configuration.

### 1.3 What an infrastructure product can evidence under AI RMF (CONCLUSION)

Prudent cannot "comply with" the AI RMF — it is an organisational framework. It can produce **artefacts** for specific outcome categories:

| Function | What Prudent can supply | What remains organisational |
|---|---|---|
| **Govern** | Versioned, signed policy bundles with authorship/approval history; role assignments for approvers; separation-of-duties enforcement on policy changes; inventory of actors (apps, agents, delegations) that are *actually* calling governed actions | Risk tolerance, accountability structures, culture, training, legal review |
| **Map** | Catalogue of governed actions with sensitivity/risk class; which actors can reach which actions (reachability graph from policy) | Context of use, impact on people, intended purpose decisions |
| **Measure** | Decision telemetry: permit/deny/approve rates, approval latency, override rates, policy-test coverage, drift between dry-run and enforce | Model evaluation, bias/robustness testing of the AI itself |
| **Manage** | Runtime treatment of risk: deny, require approval, step-up, rate limits, kill-switch/suspension of an actor, incident evidence export | Deciding to deploy/decommission a model, incident response ownership |

### 1.4 2025–2026 NIST work specific to agents

**NCCoE — "Accelerating the Adoption of Software and AI Agent Identity and Authorization"** (concept paper, DRAFT, February 2026; Booth, Fisher, Galluzzo, Roberts; comments 5 Feb – 2 Apr 2026). — VERIFIED (PDF read). Key content:
- Areas of interest: **identification** of agents (distinguish agent from human identities; manage "the range of actions an agent may take from controlled human-in-the-loop approval to autonomous action"), **authorization** (OAuth 2.0 and extensions plus policy-based access control), **access delegation** ("link specific user identities to AI agents … to support effective delegation controls and maintain accountability"), **logging and transparency**, **tracking data flows** ("provenance of user prompts and data input sources to support risk determinations and policy decisions").
- Standards under consideration: MCP, OAuth 2.0/2.1 and extensions, OpenID Connect, SPIFFE/SPIRE, SCIM, NGAC; plus SP 800-207 (Zero Trust), SP 800-63-4 (Digital Identity), NISTIR 8587 (protecting tokens and assertions).
- Questions posed that read as Prudent requirements: "How do we handle delegation of authority for 'on behalf of' scenarios?"; "How do we bind agent identity with human identity to support 'human-in-the-loop' authorizations?"; "How can we ensure that agents log their actions and intent in a tamper-proof and verifiable manner?"; "non-repudiation for agent actions and binding back to human authorization"; "least privilege … when its required actions might not be fully predictable"; "after prompt injection occurs, what controls … minimize the impact".
- Out of initial scope: external agents from untrusted sources (enterprise use cases first).
- Ultimate deliverable will be an SP 1800-series practice guide; NIST reports 600+ responses and will release resources on a rolling basis; comment summary names WIMSE and the Identity Assertion JWT Authorization Grant as relevant emerging work. — SECONDARY (search summary of pages.nist.gov/nccoe-ai-identity; not opened).

**CAISI — AI Agent Standards Initiative**, announced February 2026 (17 Feb per most sources), three pillars: industry-led agent standards, community-led open protocols, research on agent security and identity; a CAISI RFI on AI agent security closed 9 March 2026. — SECONDARY (search summaries of nist.gov announcement; page not opened). No final CAISI deliverable on agent authorization was found.

**Cyber AI Profile (NIST IR 8596)** preliminary draft 16 Dec 2025, comments closed 30 Jan 2026; **SP 800-53 Control Overlays for Securing AI Systems (COSAiS)** in development (NIST IR 8605/8605A discussion drafts). No public draft of the Cyber AI Profile beyond the preliminary draft was confirmed, and no agent-specific overlay was found. — SECONDARY.

**Implication (CONCLUSION):** NIST's direction is "apply existing identity standards (OAuth, OIDC, SPIFFE, token exchange) with profiles", not invent agent-specific identity. Prudent should consume standard credentials and add the missing pieces — delegation chain representation, action-level policy, HITL binding, tamper-evident logs — rather than mint a proprietary agent identity scheme. This also supports keeping the agent registry minimal.

---

## 2. ISO/IEC 42001:2023 and ISO/IEC 23894:2023

- **ISO/IEC 42001:2023** — AI management system (AIMS) standard, published December 2023; certifiable; clauses 4–10 (Harmonized Structure) plus normative **Annex A** controls, **38 controls in nine areas A.2–A.10**. — SECONDARY for counts (multiple vendor summaries agree; standard is paywalled and was not read).
- Annex A areas (titles per secondary sources): A.2 Policies related to AI; A.3 Internal organization; A.4 Resources for AI systems; A.5 Assessing impacts of AI systems; A.6 AI system life cycle; A.7 Data for AI systems; A.8 Information for interested parties; A.9 Use of AI systems; A.10 Third-party and customer relationships. — SECONDARY.
- **A.6.2.8 "AI system recording of event logs"** — determine the life-cycle phases in which event logging is enabled. **A.9** includes processes/objectives for responsible use and intended use (A.9.2–A.9.4); summaries say A.9.4 expects event logs/records that demonstrate adherence to intended use. — SECONDARY (exact control text not verified).

**Supportable vs not (CONCLUSION):**

| Area | Prudent can support | Cannot cover |
|---|---|---|
| A.2 Policies | Machine-enforced expression of the *operational* subset of AI policy; evidence the policy that was live at any time | Writing the AI policy, management approval, alignment with other org policies |
| A.3 Internal organization | Approver roles, SoD between policy author/approver/deployer | Defining responsibilities, reporting of concerns |
| A.4 Resources | Inventory of actors/tools observed at runtime | Compute, people, competence records |
| A.5 Impact assessment | Feed real decision data into assessments | The assessment itself |
| A.6 Life cycle | **A.6.2.8 event logs** for the operation phase; deployment gating (policy must pass tests before enforce) | Design, verification, validation of models |
| A.7 Data | Data-class attributes as policy inputs; purpose-bound access | Data quality, provenance of training data |
| A.8 Interested parties | Exportable decision explanations / evidence packs | Notices, user communications |
| A.9 Use | **Strongest fit** — enforce intended use, record adherence, human oversight | Defining intended use |
| A.10 Third parties | Per-integration trust policy, supplier tool allowlisting | Contracts, supplier assessment |

- **ISO/IEC 23894:2023** — guidance on AI risk management, adapting ISO 31000; published February 2023. Guidance only (not certifiable). Relevance: Prudent's risk-class attribute on actions and the decision telemetry are inputs to a 23894-style risk treatment loop. — RECALLED.

---

## 3. EU AI Act (Regulation (EU) 2024/1689) — as amended

### 3.1 Current timeline (December 2026)

- **Digital Omnibus on AI = Regulation (EU) 2026/1744** of 8 July 2026, amending Regulations 2024/1689, 2018/1139 and 2023/1230; OJ L 24 July 2026; ELI `http://data.europa.eu/eli/reg/2026/1744/oj`; in force 27 July 2026. — VERIFIED-MIRROR / SECONDARY (title and OJ reference from EUR-Lex search listing; EUR-Lex text timed out).
- Amended **Article 113** application dates (VERIFIED-MIRROR, quoting the consolidated text): high-risk obligations apply from **2 December 2027** for Annex III (Art. 6(2)) systems and **2 August 2028** for Annex I (Art. 6(1)) product-embedded systems. Fixed calendar dates — no standards-availability trigger found in the visible text. Public-authority legacy systems: 2 August 2030 (Art. 111(2)).
- **Article 4 (AI literacy)** replaced: obligation now to support literacy, "does not require providers or deployers to guarantee any specific level". **Article 50(7)** replaced (codes of practice / implementing act on marking AI-generated content); Art. 111(4) gives pre-August-2026 generative systems until 2 December 2026 for Art. 50(2). — VERIFIED-MIRROR.
- No amendment to Articles 12, 14 or 26 was visible in the first half of the consolidated summary; the remainder was not read. — **Unverified that they are unchanged.**
- Already applying regardless: prohibitions (Art. 5) and AI literacy since 2 Feb 2025; GPAI obligations since 2 Aug 2025. — RECALLED.

### 3.2 Article 12 — record-keeping (provider obligation)

High-risk systems must "technically allow for the automatic recording of events (logs) over the lifetime of the system", enabling traceability appropriate to intended purpose — identifying situations that may present risk or substantial modification, facilitating post-market monitoring, and monitoring operation by deployers. Specific minimum fields are enumerated only for remote biometric identification systems (period of use, reference database, matched input data, identity of the natural persons who verified results). — RECALLED (paragraph numbering 12(1)–(3) believed correct; not re-read). Providers keep automatically generated logs under their control for at least six months (Article 19). — RECALLED.

### 3.3 Article 14 — human oversight

Design so natural persons can effectively oversee the system during use; measures commensurate with risk/autonomy; overseers must be able to understand capacities and limits, **remain aware of automation bias**, correctly interpret output, **decide not to use / disregard / override / reverse** output, and **intervene or interrupt via a "stop" button or similar procedure**. For remote biometric ID, a decision must be separately verified by at least two natural persons. — RECALLED (sub-paragraph letters 14(4)(a)–(e) and 14(5) believed correct but not re-read this session).

### 3.4 Article 26 — deployer obligations (VERIFIED-MIRROR)

- **26(2)** assign human oversight to natural persons "who have the necessary competence, training and authority", and support.
- **26(5)** monitor operation per instructions for use; inform provider/authorities of risks and serious incidents.
- **26(6)** keep logs automatically generated, "to the extent such logs are under their control", for "at least six months, unless provided otherwise in applicable Union or national law".
- **26(7)** employers inform worker representatives and affected workers.
- **26(11)** Annex III deployers making or assisting decisions about natural persons inform those persons.

### 3.5 Fit for Prudent (CONCLUSION)

- Prudent customers are mostly **deployers**, and many AI-agent use cases are **not** high-risk under Annex III (e.g. refunds, SaaS admin). Credit scoring and some insurance/employment uses are. Prudent must not market itself as "AI Act compliance"; it supplies **evidence for Art. 12/19/26(6) logs, Art. 14/26(2) oversight assignment and intervention, and Art. 26(5) monitoring** — for the action layer only, not for the model's internal operation.
- Art. 14's "stop" and "override/reverse" map to actor suspension (kill switch), pending-action cancel, and compensating-action workflows. "Automation bias" maps to approval-fatigue controls (§7, T9).
- Retention defaults must be ≥ 6 months and tenant-configurable upward (sectoral law often longer).

---

## 4. OWASP

### 4.1 Top 10 for LLM Applications 2025

- Published November 2024 as the "2025" edition. — RECALLED for date; entries VERIFIED where quoted.
- **LLM01:2025 Prompt Injection** — direct and indirect injection; the list itself acknowledges that full prevention is not assured, so impact limitation matters. — RECALLED.
- **LLM06:2025 Excessive Agency** (VERIFIED, genai.owasp.org): root causes "excessive functionality; excessive permissions; excessive autonomy". Mitigations include: "Utilise human-in-the-loop control to require a human to approve high-impact actions before they are taken. This may be implemented in a downstream system (outside the scope of the LLM application)…"; "Enforce the complete mediation principle so that all requests made to downstream systems via extensions are validated against security policies"; "Implement authorization in downstream systems rather than relying on an LLM to decide if an action is allowed"; rate limiting.
- Other relevant entries (RECALLED titles): LLM02 Sensitive Information Disclosure, LLM03 Supply Chain, LLM05 Improper Output Handling, LLM10 Unbounded Consumption.

**CONCLUSION:** LLM06's mitigation list is close to a product definition for Prudent: an external, complete-mediation PEP, authorization outside the model, HITL for high-impact actions, and rate limits.

### 4.2 OWASP Top 10 for Agentic Applications (2026 edition)

**Published 9 December 2025** by the OWASP GenAI Security Project, labelled "for 2026". — VERIFIED (genai.owasp.org resource page and launch post).

| ID | Name (VERIFIED) | Prudent relevance (CONCLUSION) |
|---|---|---|
| ASI01 | Agent Goal Hijack | Cannot detect hijack in the model; bounds its effect: action-level policy, HITL, limits |
| ASI02 | Tool Misuse | Core: per-tool, per-argument policy at the PEP |
| ASI03 | Identity & Privilege Abuse | Core: actor + delegation validation, short-lived scoped credentials, revocation |
| ASI04 | Agentic Supply Chain Vulnerabilities | Partial: tool/server allowlists, definition pinning/hash, integration trust levels |
| ASI05 | Unexpected Code Execution | Mostly out of scope (sandboxing); can gate "execute" class actions |
| ASI06 | Memory & Context Poisoning | Out of scope for detection; provenance attributes as policy inputs |
| ASI07 | Insecure Inter-Agent Communication | Partial: authenticated actor chain for agent-to-agent hops via token exchange |
| ASI08 | Cascading Failures | Partial: rate/velocity limits, circuit breakers, fail-closed semantics |
| ASI09 | Human-Agent Trust Exploitation | Core: approval UX shows ground-truth action, not agent's narrative |
| ASI10 | Rogue Agents | Partial: anomaly-triggered suspension, kill switch, evidence |

**Agentic AI – Threats and Mitigations** (Agentic Security Initiative taxonomy) first released February 2025; minor update v1.1 synchronised with the Top 10 on 9 Dec 2025. — VERIFIED (launch post). The commonly cited T1–T15 numbering (e.g. T1 Memory Poisoning, T2 Tool Misuse, T3 Privilege Compromise, T6 Intent Breaking & Goal Manipulation, T9 Identity Spoofing, T10 Overwhelming Human-in-the-Loop, T8 Repudiation & Untraceability) is **RECALLED only — the launch page did not show it**; re-verify against the PDF before citing numbers. Related outputs: Agentic Threat Modelling Guide and Securing Agentic Applications guidance (exact titles/dates unverified).

---

## 5. Model Context Protocol (MCP)

**Current version: `2026-07-28`** (all "latest" spec pages link to this version). — VERIFIED.

### 5.1 Authorization (VERIFIED, quoted)

- Authorization is **OPTIONAL**; HTTP transports SHOULD conform; **stdio SHOULD NOT** follow it and "instead retrieve credentials from the environment". → *a large class of local MCP deployments has no protocol-level authorization at all.*
- Based on OAuth 2.1 draft-13, RFC 6750, 8414, 7591, **8707 (resource indicators)**, **9728 (protected resource metadata)**, **9207 (issuer identification)**, Client ID Metadata Documents draft-00, OIDC Discovery.
- MCP servers MUST implement RFC 9728; clients MUST send `resource` in auth and token requests; **Dynamic Client Registration is deprecated** as of 2026-07-28 (CIMD is the SHOULD).
- Token handling: servers "MUST validate that access tokens were issued specifically for them as the intended audience"; "MUST only accept tokens that are valid for use with their own resources"; "**MUST NOT accept or transit any other tokens**". Tokens MUST NOT be in query strings.
- Runtime insufficient scope → 403 with `WWW-Authenticate: Bearer error="insufficient_scope", scope=…`; clients SHOULD do a **step-up** flow; servers SHOULD emit all scopes needed in one challenge.
- Clients MUST validate `iss` per RFC 9207 before redeeming codes (mix-up defence).

### 5.2 Security best practices page (VERIFIED)

- **Confused deputy** (MCP proxy with static client ID + DCR + consent cookie): proxies MUST implement per-client consent before forwarding, exact redirect URI matching, single-use short-lived `state` set only after consent.
- **Token passthrough**: explicitly forbidden; risks named include "Accountability and Audit Trail Issues" — downstream logs show the wrong identity.
- **SSRF** in OAuth metadata discovery and CIMD fetching (block private ranges, egress proxy).
- **Session hijacking → now "State Handle Hijacking"**: MCP is **stateless as of 2026-07-28** ("no protocol-level sessions"); servers MUST verify all inbound requests and MUST NOT treat possession of a state handle as authentication; SHOULD bind handles to the verified user. Session-ID guidance survives only for ≤ 2025-11-25.
- **Local MCP server compromise**, **OAuth URL validation** (javascript: XSS, shell injection), **stdio proxy escalation**, **mix-up**, **localhost redirect impersonation**, **CIMD trust policies**, **scope minimization** (progressive least-privilege scopes; log elevation events with correlation IDs).

### 5.3 Tools page (VERIFIED)

- "There **SHOULD** always be a human in the loop with the ability to deny tool invocations."
- "Clients **MUST** consider tool annotations to be untrusted unless they come from trusted servers."
- `tools/list` set MAY vary by authorization presented; servers MAY emit `notifications/tools/list_changed`.
- Servers MUST validate inputs, implement access controls, rate-limit, sanitize outputs; clients SHOULD confirm sensitive ops, show inputs before calling, validate results, **log tool usage for audit purposes**.
- `tools/call` = `{name, arguments}`; `InputRequiredResult` (multi-round-trip, e.g. elicitation) exists — a natural carrier for "approval pending".
- `x-mcp-header` lets selected primitive arguments be mirrored as `Mcp-Param-*` HTTP headers so intermediaries can route **without parsing the body** — useful to a gateway PEP, but header values are visible to intermediaries and are a server-asserted mirror, so a PEP must still verify against the body (CONCLUSION).

### 5.4 Tool poisoning / rug pulls

Not named as such on the two spec pages read. The spec's controls that bear on them are: annotations untrusted; `list_changed` notifications (a definition can change after approval = "rug pull"); supply-chain is OWASP **ASI04**. The terms originate in 2025 security research (Invariant Labs, April 2025 — SECONDARY/RECALLED).

### 5.5 Where Prudent sits around MCP (CONCLUSION)

```mermaid
flowchart LR
  A[Agent / MCP client] -->|tools/call + token aud=gateway| G[Prudent MCP gateway PEP]
  G -->|decision request: actor chain, tool, args, resource| P[Prudent PDP]
  P -->|permit / deny / approval_required / step_up| G
  G -->|new token aud=MCP server, via token exchange| S[Upstream MCP server]
  G -.->|InputRequiredResult or 403 insufficient_scope| A
  G -->|decision + outcome record| E[(Evidence log)]
```

- The gateway is itself an MCP server to the client (own audience, own RFC 9728 metadata) and an MCP client to upstream servers — so it **must not pass the client token through**; it obtains a downstream token (RFC 8693 token exchange or a per-server credential) — this is the MCP spec's rule, not a design preference.
- Pin tool definitions by hash at approval time; treat `list_changed`/description diffs as a policy event (re-approval) — rug-pull mitigation.
- Approval-required maps to an `InputRequiredResult`/elicitation or a pending-result handle; step-up maps to 403 `insufficient_scope`.
- Limitation: **stdio** local servers bypass any network PEP unless the host launches them through a Prudent-controlled wrapper; Prudent cannot enforce what it does not mediate. An SDK/in-process PEP or a downstream-API PEP is required for those.

---

## 6. Sector overlays for the four validation scenarios

### 6.1 Financial services (agent-initiated payment / transfer)

- **PSD2 SCA dynamic linking** — Commission Delegated Regulation (EU) 2018/389 (RTS on SCA and CSC), Article 5: for remote electronic payments the authentication code must be specific to the **amount and payee** agreed by the payer, the payer made aware of both, and any change invalidates the code. — RECALLED (article number well established; not re-read).
  - **CONCLUSION (key design analogy):** a human approval must be **cryptographically bound to a canonical hash of the action** (amount, currency, payee, account, tenant, actor chain). Any parameter change after approval voids it. This is the single most transferable control in this note.
- **PSD3 / PSR**: European Parliament plenary adopted both on **15 December 2026**; awaiting OJ publication; PSR applies 21 months after entry into force; SCA definition retained, application widened (e.g. payment-app activation, payee changes). — SECONDARY. Article numbers may change in legal-linguistic finalisation.
- **Maker-checker / four-eyes**: universal banking control (initiator ≠ authoriser, limits by role). CBN publishes risk-based cybersecurity frameworks for DMBs/PSPs; I did **not** verify a specific CBN clause mandating maker-checker for agent-initiated actions — do not cite one. — CONCLUSION/unverified.
- **PCI DSS v4.0.1** (June 2024; v4.0 future-dated requirements effective 31 March 2025): **Requirement 10** — log and monitor all access to system components and cardholder data; audit trail fields (user, event type, date/time, success/failure, origin, affected resource), protection of logs from modification, review, retention ≥ 12 months with 3 months immediately available. — RECALLED (sub-requirement numbers not cited deliberately). Prudent evidence is *supporting*, not the CDE's own Req. 10 logging.

### 6.2 Healthcare (agent accessing/updating patient records)

- **HIPAA Security Rule 45 CFR 164.312(b) Audit controls** — implement mechanisms that record and examine activity in systems containing ePHI. — RECALLED.
- **164.312(a)(2)(i) Emergency access procedure** (required implementation specification) — the regulatory basis usually cited for **break-glass**. — RECALLED.
- **Minimum necessary** — 164.502(b) and 164.514(d). — RECALLED.
- **Purpose of use**: HL7 FHIR/HL7 v3 `PurposeOfUse` vocabulary (e.g. TREAT, HPAYMT, HOPERAT, ETREAT for emergency treatment) is the established way to carry purpose in authorization context. — RECALLED.
- **CONCLUSION:** purpose-of-use must be a first-class decision attribute bound into the evidence; break-glass = a policy outcome "permit with obligations" (heightened logging, mandatory retrospective review, notification), never a silent bypass. Note: proposed HIPAA Security Rule amendments (NPRM published January 2025) were not re-checked for final status — **unverified**.

### 6.3 E-commerce refunds (agent issuing refunds)

- Abuse patterns: refund to a different instrument than the original (laundering/cash-out), refund exceeding original capture, repeated partial refunds below thresholds (structuring), refund-then-chargeback double recovery, insider/agent collusion, social engineering of support agents. — CONCLUSION drawn from general industry practice.
- Card-scheme rules at a high level: refunds (credits) should go back to the card used for the original purchase, and should not exceed the original amount. — SECONDARY/RECALLED; scheme rulebook clause numbers not verified.
- **CONCLUSION:** policy needs *stateful* context (original order, prior refunds, cumulative amounts per customer/agent/time-window) — pure request-attribute ABAC is insufficient; velocity limits must be keyed on time windows the abuse cannot freeze.

### 6.4 Enterprise SaaS privileged access (agent performing admin actions)

- **SOC 2** — AICPA Trust Services Criteria (2017, revised points of focus 2022): **CC6** Logical and Physical Access Controls (CC6.1 logical access security, CC6.2–CC6.3 provisioning/authorization and removal incl. least privilege & segregation of duties, CC6.6 boundary protection, CC6.8 unauthorized software); CC7 monitoring; CC8.1 change management. — RECALLED (point-of-focus wording not re-read).
- Least privilege / SoD: NIST SP 800-53 AC-5 (Separation of Duties), AC-6 (Least Privilege), AU-2/AU-3/AU-9/AU-10 (event logging, content, protection of audit info, non-repudiation). — RECALLED.
- **CONCLUSION:** JIT elevation (time-boxed grants), two-person approval for destructive/admin actions, approver ≠ requester ≠ delegating principal, and change-control evidence for policy edits themselves.

---

## 7. Agentic threat catalogue (for the threat model)

Framework abbreviations: **ASI** = OWASP Top 10 Agentic 2026 (VERIFIED names); **LLM** = OWASP LLM Top 10 2025; **ATM** = OWASP Agentic Threats & Mitigations (T-numbers RECALLED, unverified); **MCP** = MCP 2026-07-28 security best practices (VERIFIED); **NCCoE** = agent identity concept paper (VERIFIED); **AIA** = EU AI Act.

| # | Threat | Named by | Prudent control (CONCLUSION) | Residual / cannot cover |
|---|---|---|---|---|
| T1 | Compromised agent identity / spoofing | ASI03; ATM "identity spoofing"; NCCoE (identification, authentication) | Workload identity (SPIFFE/mTLS or private_key_jwt), short-lived tokens, per-actor keys, status check on every decision | Compromise of the host running the agent |
| T2 | Credential theft / token replay | ASI03; MCP token passthrough & scope minimization; NISTIR 8587 (cited by NCCoE) | Sender-constrained tokens (DPoP/mTLS), audience restriction, short TTL, revocation propagation to **derived** credentials (approvals, cached decisions) | Theft within TTL before revocation |
| T3 | Prompt injection → unauthorised action | LLM01; ASI01; NCCoE §6 | Out-of-model authorization; action-level policy; HITL on high-impact; provenance/taint attribute ("instruction from untrusted content") as policy input | Detection of the injection itself |
| T4 | Privilege escalation | LLM06 (excessive permissions); ASI03; ATM privilege compromise | Effective authority = intersection(principal, delegation, agent scope, policy); no scope widening across hops | Over-broad grants configured by the customer |
| T5 | Delegation abuse / confused deputy | MCP confused deputy & token passthrough; NCCoE "on behalf of"; ASI03 | Explicit actor chain (RFC 8693 `act` claim style), delegation constraints (purpose, amount, expiry), downstream token per hop | Delegations the principal genuinely but unwisely granted |
| T6 | Cross-tenant access | (general multi-tenancy; not agent-specific in the frameworks read) | Tenant ID from verified credential only, never from request body; tenant-scoped keys, policies, evidence; DB-level isolation | — |
| T7 | Policy tampering | ISO 42001 A.2/A.6 (CONCLUSION mapping); SOC 2 CC8.1; SP 800-53 AU-9 | Signed policy bundles, SoD on policy changes, policy version hash recorded in every decision, dry-run before enforce | Malicious but properly approved policy |
| T8 | Approval bypass | LLM06 (HITL); AIA Art. 14 | PEP refuses execution without a valid approval artifact bound to the action hash; approval single-use; approver ≠ requester | Downstream systems reachable without the PEP |
| T9 | Approval fatigue / social engineering of approvers | ASI09; ATM "overwhelming HITL"; AIA Art. 14 automation bias | Risk-tiered routing (not everything goes to humans), rate limits on approval requests, render the canonical action (not agent prose), friction for high-value, approver metrics | Human judgment errors |
| T10 | Replay (of requests, decisions, approvals) | MCP state handle hijacking, `state` single-use; PSD2 dynamic linking (analogy) | Nonces + idempotency keys with full dimensions (tenant, actor, action hash), decision TTL, single-use approvals | — |
| T11 | Audit manipulation / repudiation | NCCoE "tamper-proof and verifiable", non-repudiation; ATM repudiation; AIA Art. 12/19/26(6); PCI Req. 10; HIPAA 164.312(b); SP 800-53 AU-9/AU-10 | Append-only hash-chained log, periodic signed checkpoints anchored externally, write-only ingest role, independent verifier tool | Events never sent to Prudent (unmediated actions) |
| T12 | Malicious integrations / tool poisoning / rug pulls | ASI04; ASI02; MCP "annotations untrusted", local server compromise, CIMD trust | Tool allowlist per tenant, definition hash pinning, re-approval on `list_changed`, integration trust tiers | Malicious behaviour behind an unchanged definition |
| T13 | Event-processing failures (lost/duplicated/out-of-order decision or outcome events) | ASI08 cascading failures (partial) | Transactional outbox, at-least-once + idempotent consumers, outcome reconciliation (decision without outcome = alert), fail-closed policy per action class | Availability vs. safety trade-off is a customer choice |
| T14 | Excessive autonomy / rogue agent | LLM06; ASI10 | Velocity limits, anomaly-triggered suspension, kill switch (AIA Art. 14 "stop") | Behavioural detection quality |
| T15 | SSRF via discovery/metadata fetching (gateway as MCP client) | MCP SSRF | Egress proxy, private-range blocking in the gateway | — |

---

## 8. Standards-to-capability mapping

| Standard | Requirement (as verified/recalled) | Prudent capability | Evidence produced | Prudent cannot cover |
|---|---|---|---|---|
| NIST AI RMF 1.0 GOVERN | Policies, roles, accountability for AI risk | Versioned signed policies; approver roles; SoD on policy changes | Policy history with approvals; role assignments | Risk appetite, culture, training |
| NIST AI RMF MANAGE | Treat and monitor risks in operation | Runtime deny/approve/step-up; suspension | Decision log; suspension records | Model-level remediation |
| NIST AI RMF MEASURE | Track metrics of risk | Decision/override/approval-latency telemetry | Metrics export | Model evaluation |
| NCCoE agent IAM (draft) | Identification, authorization, delegation, logging, data-flow provenance, HITL binding, non-repudiation | Actor-chain validation, PDP, delegation constraints, provenance attributes, approval bound to action hash, hash-chained evidence | Per-action evidence record linking agent ↔ principal ↔ approver | Agent attestation of the runtime itself |
| ISO/IEC 42001 A.6.2.8 | Event logging in defined life-cycle phases | Operation-phase action logging | Log + retention config | Design/test-phase logging |
| ISO/IEC 42001 A.9 | Responsible / intended use | Policy enforcing intended use | Records of adherence and denials | Defining intended use |
| ISO/IEC 42001 A.10 | Third-party relationships | Integration trust tiers, tool allowlists | Integration register snapshot | Contracts, supplier audits |
| EU AI Act Art. 12 / 19 | Automatic event logs; provider retains ≥ 6 months | Action-layer logs (if the provider embeds Prudent) | Tamper-evident log | Logs of model internals |
| EU AI Act Art. 14 | Oversight, override, stop, automation-bias awareness | HITL routing, cancel/reverse, kill switch, approval UX | Approval records with approver identity, time, action hash | Competence of overseers |
| EU AI Act Art. 26(2),(5),(6) | Assign competent overseers; monitor; keep logs ≥ 6 months | Approver role assignment; monitoring telemetry; configurable retention | Role assignment history; retention policy proof | Training records; incident reporting to authorities |
| OWASP LLM06 | HITL for high impact, complete mediation, authorization outside the LLM, rate limits | PEP + PDP + approvals + limits | Decision records | Functionality minimisation inside the agent |
| OWASP LLM01 / ASI01 | Limit impact of injection | Out-of-model policy, taint attributes | Denials attributable to policy | Injection detection |
| OWASP ASI02/03/04/09/10 | See §4.2 | See §4.2 | Decision/approval/suspension records | See §4.2 |
| MCP 2026-07-28 authorization | Audience validation; no token passthrough; RFC 8707/9728; step-up | Gateway as its own resource; token exchange downstream; 403 insufficient_scope step-up | Token-exchange and decision records per hop | stdio servers not routed through the gateway |
| MCP tools security | HITL ability to deny; annotations untrusted; log tool usage | Approval flow; definition pinning; tool-call log | Tool-call evidence | Upstream server bugs |
| PSD2 RTS Art. 5 (analogy) | Authentication bound to amount + payee | Approval bound to canonical action hash | Signed approval artifact | Regulated SCA itself (bank's duty) |
| PCI DSS v4.0.1 Req. 10 | Audit trails, protection, review, retention | Supporting action logs, integrity, export | Log extracts | CDE system logging |
| HIPAA 164.312(b), 164.312(a)(2)(i), 164.502(b) | Audit controls; emergency access; minimum necessary | Purpose-of-use policy; break-glass with obligations; field-level minimisation obligations | Access evidence with purpose; break-glass review queue | Covered-entity policies, BAAs |
| SOC 2 CC6 / CC8.1 | Least privilege, SoD, access removal, change management | JIT grants, two-person rules, revocation, policy change control | Access decision and change logs | Entity-level control environment |

---

## 9. Design requirements distilled (CONCLUSION)

1. **External complete mediation** is the common ask across OWASP LLM06, MCP tools guidance, and NCCoE — Prudent's value is proportional to the fraction of actions it actually mediates; unmediated paths must be visible as a gap, not hidden.
2. **Approval bound to action content** (PSD2 dynamic-linking analogy; ASI09) and single-use.
3. **Actor chain, not a single identity** — principal, delegation, agent, application, tenant — using standard token-exchange semantics; no proprietary agent identity.
4. **Tamper-evident, independently verifiable evidence** with policy-version and input hashes in every record (NCCoE, AIA Art. 12/26(6), PCI Req. 10, HIPAA audit controls).
5. **Retention ≥ 6 months by default**, configurable to sector minimums (PCI 12 months; others longer).
6. **Fail-closed by action class**, explicit and visible, with reconciliation of decisions against outcomes.
7. **Do not claim compliance** with any framework; claim evidence for named controls, with the "cannot cover" column shown to customers.

## 10. Open verification items

- EUR-Lex text of Reg. 2026/1744 (confirm Arts. 12/14/26 untouched; confirm dates).
- Exact Article 12 and 14 sub-paragraph numbering in 2024/1689 (recalled).
- OWASP Agentic Threats & Mitigations T-numbering (recalled).
- ISO/IEC 42001 Annex A control wording (paywalled; secondary only).
- NIST AI 600-1 date and action IDs; SI RMF 2.0 draft content.
- PSD3/PSR OJ publication; HIPAA Security Rule NPRM final status; any CBN guidance specific to AI/agents.

## Sources consulted this session

- NIST AI RMF page — https://www.nist.gov/itl/ai-risk-management-framework
- NCCoE concept paper PDF — https://www.nccoe.nist.gov/sites/default/files/2026-02/accelerating-the-adoption-of-software-and-ai-agent-identity-and-authorization-concept-paper.pdf
- NIST news, concept paper — https://www.nist.gov/news-events/news/2026/02/new-concept-paper-identity-and-authority-software-agents
- CAISI initiative (search summary) — https://www.nist.gov/caisi/ai-agent-standards-initiative
- NIST IR 8596 (search summary) — https://csrc.nist.gov/pubs/ir/8596/iprd
- MCP authorization — https://modelcontextprotocol.io/specification/latest/basic/authorization
- MCP security best practices — https://modelcontextprotocol.io/specification/latest/basic/security_best_practices
- MCP tools — https://modelcontextprotocol.io/specification/latest/server/tools
- OWASP Agentic Top 10 — https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/ and https://genai.owasp.org/2025/12/09/owasp-top-10-for-agentic-applications-the-benchmark-for-agentic-security-in-the-age-of-autonomous-ai/
- OWASP LLM06:2025 — https://genai.owasp.org/llmrisk/llm062025-excessive-agency/
- EU AI Act Art. 26 mirror — https://artificialintelligenceact.eu/article/26/
- Digital Omnibus consolidated — https://artificialintelligenceact.eu/ai-act-explorer/digital-omnibus/ ; EUR-Lex ELI http://data.europa.eu/eli/reg/2026/1744/oj (not reachable)
- PSD3/PSR adoption (secondary) — https://www.stibbe.com/publications-and-insights/what-changes-now-that-the-european-parliament-has-adopted-psd3-and-the-psr
- ISO 42001 Annex A (secondary) — https://www.isms.online/iso-42001/annex-a-controls/a-6-ai-system-life-cycle/a-6-2-8-ai-system-recording-of-event-logs/
