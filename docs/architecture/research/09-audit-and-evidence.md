# 9. Audit and evidence architecture

**Status:** Proposed. See ADR-010.

## 9.1 Questions the evidence must answer

| Question | Field(s), in the decision record or evidence events |
|---|---|
| Who requested the operation? | `actor_digest` + principal id + credential `jti` + assurance level |
| Which application or agent initiated it? | application id, agent id, delegation chain ids at their epochs |
| What operation was requested? | action type, resource ref, `action_digest`, parameter commitments |
| Which policy was evaluated, and which version? | `policy_set_hash`, tier hashes, policy version id |
| Why was the decision made? | determining policy ids per tier, reason codes, obligations, counter values used |
| Was approval required? | outcome + `approval.requested` |
| Who approved or rejected it? | `approval.vote` events: person, `acr`, `auth_time`, assertion digest |
| Was the operation executed? | `execution.reported` (status, enforcement level, PEP id) or `decision.unreported` |
| What was the final outcome? | `outcome_digest` from the report, plus the optional `outcome.verified` event |

## 9.2 Layers

```mermaid
flowchart LR
  subgraph L1["L1 write path (same transaction as the state change)"]
    TX[module transaction] --> EE[(evidence_events<br/>append-only, per-tenant chain)]
  end
  subgraph L2["L2 sealing (worker, every 5 min)"]
    EE --> MK[Merkle tree over new events<br/>RFC 9162-style hashing]
    MK --> CP[Signed checkpoint<br/>C2SP signed-note, KMS key]
  end
  subgraph L3["L3 anchoring"]
    CP --> TSA[RFC 3161 timestamp]
    CP --> WORM[(Sealed segment JSONL<br/>object lock, compliance mode)]
    CP --> PUB[GET /v1/evidence/checkpoints/latest<br/>tenants store and countersign]
  end
  subgraph L4["L4 export"]
    WORM --> BUN[Evidence bundle<br/>events + inclusion proofs + consistency proofs<br/>+ checkpoints + TSA tokens + policy source<br/>DSSE / in-toto envelope]
    BUN --> VER[Open-source offline verifier]
  end
```

**L1. Chained events.**
- `evidence_events(tenant_id, environment, seq, prev_hash, event_hash, type, schema_version, subject_ids, payload_canonical, payload_commitments, decision_id, trace_id, created_at)`.
- `seq` is gap-free per `(tenant, environment)`. It is assigned under a per-chain lock: a `chain_heads` row taken `FOR UPDATE`.
- `event_hash = SHA-256(prev_hash ‖ JCS(event without hash fields))`.
- Hashes are computed over **canonical JSON**, never over `jsonb::text` [R].
- **Per-tenant chains**, not one global chain, so one tenant's write rate cannot serialise the others [R].
- Written by the owning module through `evidence.append(tx, event)` in the **same transaction** as the change it records. If the transaction rolls back, the evidence rolls back with it, and an evidence-write failure fails the operation.

Audit written after commit, or written with its failures swallowed, is exactly what this rule forbids [R].

**L2. Sealing.** Every five minutes (configurable per tenant, down to one minute), the worker:
1. reads unsealed events per chain;
2. builds a Merkle tree using RFC 9162 leaf and node prefixes;
3. writes a checkpoint (origin, tree size, root hash, previous checkpoint hash);
4. signs the checkpoint with the tenant's evidence key in KMS.

**L3. Anchoring.**
- Each checkpoint root is timestamped with an RFC 3161 TSA [V standard]. A qualified eIDAS TSA is an option for EU tenants.
- The sealed segment (JSONL events, tree and checkpoint) is written to object storage under a **compliance-mode lock**. In S3, compliance mode prevents deletion or overwrite by any user, including root, for the retention period [V].
- Tenants can pull checkpoints and keep their own copies, or countersign them. That is the cheapest strong guarantee: Prudent cannot rewrite history without the tenant's stored checkpoint disagreeing.

**L4. Export.** A bundle covers a decision, a case or a time range. It contains:
- the events;
- Merkle inclusion proofs;
- consistency proofs between checkpoints;
- the checkpoints and TSA tokens;
- the policy source for every referenced `policy_set_hash`;
- approval records;
- a manifest in a DSSE envelope with an in-toto Statement (predicate type `https://prudent.dev/attestation/decision/v1`, to be registered).

The open-source verifier checks:
- signatures;
- chain continuity;
- inclusion and consistency;
- TSA tokens;
- that each recorded `policy_set_hash` matches the included source.

## 9.3 What makes it tamper-evident, and what does not

| Threat | Protected by | Not protected by |
|---|---|---|
| App bug updates or deletes evidence | Append-only privileges plus a `BEFORE UPDATE OR DELETE` trigger | — |
| Insider with database superuser rewrites unsealed events | A short sealing interval. Optionally, event hashes are streamed to a second store under different administration | Triggers: a superuser can disable them [R] |
| Insider rewrites sealed history | A recomputed root disagrees with the signed checkpoint, the TSA token and the tenant-held checkpoint copies. The WORM segment cannot be overwritten | — |
| Prudent (the company) rewrites history | Tenant-held checkpoints and the RFC 3161 timestamps | — |
| PEP lies in an execution report | Outcome verification for E2/E3 (Phase 5). Reconciliation. The enforcement level is recorded | Evidence alone: a report is a signed claim |
| Event never sent (unmediated action) | Nothing: Prudent cannot record what it does not see | Gap reports show the mediated share of actions per catalogue type (enforcement coverage metric) |

Amazon QLDB reached end of support on 31 July 2025 [V]. Evidence must therefore be **portable and independently verifiable**, and must not depend on any one managed ledger product.

## 9.4 Personal data and erasure

Decision inputs often contain personal data: patient ids, account numbers, emails.
- By default the chain stores **salted commitments** (HMAC with a per-tenant key) of personal fields, plus a non-personal redacted view.
- Plaintext, when a tenant wants it retained, goes in a separate `evidence_payloads` table, encrypted under a per-tenant data key.
- Erasure means deleting the payload row or destroying its key (crypto-shredding). The chain stays verifiable because only commitments are hashed.
- Each catalogue attribute's `data_class` drives this automatically: `personal`, `special_category` (health) and `payment_card` are never stored in plaintext in the chain.

## 9.5 Retention

- **Policy per tenant**, at least 6 months by default. That is the EU AI Act Art. 26(6) deployer floor for high-risk systems [V-mirror].
- Configurable upwards: PCI DSS requires 12 months with 3 immediately available [R-recalled]. Sector rules may require longer.
- Database partitions are dropped only after their segment is sealed, timestamped and written to the WORM store. A partition with unsealed rows is never dropped; the retention job refuses.
- Legal hold suspends drops for a tenant or case.

## 9.6 Access to evidence

- **Query API:** filters by decision, actor, agent, delegation, action type, outcome and time. Cursors order by **commit order**, not by sequence allocation (a `BIGSERIAL` cursor skips rows when transactions commit out of order [R]). Per-chain `seq` is commit-ordered by construction, because it is assigned under the chain lock.
- **Streaming:** Standard Webhooks and SIEM export (OCSF mapping in a later phase).
- **Operator access** to evidence is itself an evidence event.

## 9.7 Not audit: telemetry

OpenTelemetry spans (`prudent.decide` with `prudent.*` attributes, linked to GenAI and MCP conventions, which have *Development* status in a dedicated repo [V]) are **diagnostics only**. Traces are sampled, mutable and lossy. Evidence records hold the `trace_id` for correlation. Spans never hold tool arguments or personal data.
