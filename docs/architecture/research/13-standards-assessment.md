# 13. Standards and framework assessment

**Status:** Research summary, 24 December 2026. This is not legal advice. Full notes and source URLs are in `research/notes/standards-and-threats.md`.

Markers used below:

| Marker | Meaning |
|---|---|
| [V] | Verified from the primary source |
| [V-mirror] | Verified from a faithful mirror of the legal text, because EUR-Lex was unreachable |
| [R-recalled] | Long-standing text that was not re-read this session |
| [R] | Conclusion drawn in this document |

**Position [R]:** Prudent cannot make an organisation compliant with any framework. It produces **evidence for named controls** at the action layer, and it publishes a "cannot cover" column next to every claim.

## 13.1 Framework status (verified dates)

| Framework | Status as of Dec 2026 |
|---|---|
| NIST AI RMF 1.0 (AI 100-1) | Published 26 Jan 2023 [V]. NIST released an initial public draft of a successor, titled **"SI RMF 2.0"**, on 9 Dec 2026; comments are due 8 Feb 2027 [V]. Prudent cites 1.0 subcategories only, and keeps its mapping table data-driven so it can be re-pointed |
| NIST NCCoE agent identity and authorisation concept paper | Draft, Feb 2026 [V]. It explores OAuth/OIDC/SPIFFE/SCIM/NGAC/MCP, asks how "on behalf of" delegation works, how agent identity binds to human approval, and how to keep "tamper-proof and verifiable" logs. These read as Prudent's requirements |
| ISO/IEC 42001:2023 | AI management system. Annex A has 38 controls in areas A.2–A.10 [S, paywalled]. A.6.2.8 covers event logs and A.9 covers responsible and intended use [S] |
| EU AI Act (Reg. 2024/1689) as amended by **Reg. (EU) 2026/1744** (Digital Omnibus) | In force 27 Jul 2026. High-risk obligations now apply from **2 Dec 2027** for Annex III systems and **2 Aug 2028** for Annex I systems [V-mirror]. Whether Articles 12, 14 and 26 were left unchanged is **not verified** |
| OWASP Top 10 for LLM Applications 2025 | LLM06 Excessive Agency mitigations: human approval for high-impact actions, "complete mediation", "authorization in downstream systems rather than relying on an LLM" [V] |
| OWASP Top 10 for Agentic Applications 2026 | Published 9 Dec 2025, ASI01–ASI10 [V] |
| MCP specification 2026-07-28 | Stateless protocol. Dynamic Client Registration deprecated. Token passthrough forbidden. RFC 8707/9728/9207 required. Tool annotations untrusted [V] |
| OpenID AuthZEN Authorization API 1.0 | Final specification, Jan 2026 [V] |
| PSD2 RTS (Reg. 2018/389) Art. 5, dynamic linking | Used as an analogy [R-recalled]. The European Parliament adopted PSD3/PSR on 15 Dec 2026; publication in the Official Journal is pending [S] |

## 13.2 Standards-to-capability mapping

| Standard / requirement | Prudent capability | Evidence produced | Prudent cannot cover |
|---|---|---|---|
| NIST AI RMF **GOVERN** (policies, roles, accountability) | Versioned, content-hashed policy; separation of duties on widening changes; approver roles | Policy activation history with approvers | Risk appetite, culture, training |
| NIST AI RMF **MAP** | Action catalogue with risk and data classes; policy reachability | Catalogue snapshots | Context of use, impact on people |
| NIST AI RMF **MEASURE** | Decision, override and approval-latency metrics; enforcement coverage | Metrics export | Evaluation of the model itself |
| NIST AI RMF **MANAGE** | Deny, approve, step-up, restrict; kill switch | Decision and suspension records | Model remediation |
| NCCoE agent IAM | Actor chain, delegation, human approval bound to the action, tamper-evident logs | Per-action record linking agent, principal, approver and outcome | Runtime attestation of the agent itself (optional SPIFFE) |
| ISO 42001 A.6.2.8 | Operation-phase event logging | Chain, checkpoints and retention configuration | Logging in the design and test phases |
| ISO 42001 A.9 | Enforcing intended use (catalogue + policy + mandate) | Adherence and deny records | Defining intended use |
| ISO 42001 A.10 | Integration allowlists and trust tiers | Integration register snapshots | Contracts, supplier audits |
| EU AI Act Art. 12 / 19 | Action-layer logs, where the provider embeds Prudent | Tamper-evident log | Logs of model internals |
| EU AI Act Art. 14 | Approval routing, override and cancel, the "stop" (kill switch), automation-bias controls | Votes with identity, authentication strength and digest | Overseer competence |
| EU AI Act Art. 26(2)(5)(6) | Approver assignment, monitoring, retention ≥ 6 months [V-mirror] | Role history; retention proof | Training records; incident reporting to authorities |
| OWASP LLM06 / ASI02 / ASI03 | PEP + PDP + approvals + limits + delegation | Decision records | Minimising the agent's own functionality |
| OWASP LLM01 / ASI01 | Out-of-model authority; taint attributes | Denials attributable to policy | Detecting the injection |
| OWASP ASI04 | Tool and integration allowlists; definition pinning | Allowlist and hash-drift events | Malicious behaviour behind an unchanged definition |
| OWASP ASI09 | Ground-truth approval rendering; approver fatigue controls | Approver behaviour metrics | Human judgement |
| OWASP ASI10 | Velocity limits, anomaly suspension, kill switch | Suspension records | Quality of behavioural detection |
| MCP 2026-07-28 authorisation | Gateway as its own audience; token exchange per hop; step-up via `insufficient_scope` | Per-hop decision and token-exchange records | stdio servers not routed through a PEP |
| PSD2 Art. 5 (analogy) | Approval and decision tokens bound to the action digest | Signed approval artefact | The bank's regulated SCA itself |
| PCI DSS v4.0.1 Req. 10 [R-recalled] | Supporting action logs, integrity, export, 12-month retention option | Log extracts | Logging inside the cardholder data environment |
| HIPAA §164.312(b), §164.312(a)(2)(i), §164.502(b) [R-recalled] | Purpose-of-use policy; break-glass as permit with obligations; field-level minimisation | Access evidence with purpose; break-glass review queue | Covered-entity policies, business associate agreements (BAAs) |
| SOC 2 CC6 / CC8.1 [R-recalled] | Just-in-time grants, two-person rules, revocation, policy change control | Access and change records | The entity-level control environment |

## 13.3 Design requirements the standards impose

1. **Complete mediation is the common ask.** It appears in OWASP LLM06, the MCP tools guidance and the NCCoE paper. Prudent's value scales with the share of actions it actually mediates, so it reports coverage.
2. **Approval bound to action content, and single-use.** This comes from PSD2 dynamic linking (by analogy) and OWASP ASI09.
3. **An actor chain built on standard token-exchange semantics.** No proprietary agent identity (NCCoE direction).
4. **Every record carries the policy-version and input hashes.** Required by NCCoE, EU AI Act Art. 12/26(6), PCI Req. 10 and HIPAA audit controls.
5. **Retention of at least 6 months by default, configurable upward.**
6. **Fail-closed by action class**, explicit and visible.
7. **Never claim compliance.** Claim evidence for named controls.

## 13.4 Items still to verify before customer-facing use

- Whether Articles 12, 14 and 26 are unchanged under Reg. 2026/1744; read the EUR-Lex text.
- The NIST SI RMF 2.0 draft content and its subcategory mapping.
- The ISO 42001 Annex A control wording, which needs a licensed copy.
- OWASP Agentic Threats & Mitigations T-numbering.
- HIPAA Security Rule NPRM final status.
- Any CBN guidance specific to AI or agent-initiated transactions, if the pilot is in Nigeria. No such clause was found, so none is cited.
