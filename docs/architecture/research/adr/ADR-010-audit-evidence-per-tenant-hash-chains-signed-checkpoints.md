# ADR-010: Audit evidence: per-tenant hash chains, signed checkpoints, RFC 3161 timestamps, WORM segments, offline verifier

**Status:** Proposed. Awaiting approval. Not implemented.
**Date:** 2026-12-24

## Context
Evidence is Prudent's product. An audit table with no immutability trigger, no chain and no signature, written after commit, proves nothing [R]. QLDB was retired on 31 Jul 2025 [V]. Regulators and auditors need verification that does not depend on trusting Prudent.

## Options considered
(a) An append-only table only. (b) A managed ledger database. (c) **Per-tenant hash chain in Postgres written in the same transaction, with periodic Merkle checkpoints (C2SP signed-note, KMS key per tenant), RFC 3161 timestamps, sealed JSONL segments under a compliance-mode object lock, DSSE/in-toto bundles and an open-source verifier.** (d) A Tessera transparency log now.

## Decision (recommended)
Option (c).
- Personal data in the chain is stored as salted commitments; plaintext is kept separately and can be crypto-shredded.
- Retention defaults to ≥ 6 months and is configurable upwards.
- Partitions are dropped only after sealing and WORM.
- Tessera is deferred; the checkpoint format is compatible with it.

## Trade-offs
Strong, portable guarantees at modest cost. The 5-minute unsealed window is the residual exposure to a database superuser.

## Risks
TSA availability (queue and retry; the checkpoint is valid without the token until it is stamped). Key management.

## Conditions for reconsideration
Volume or tenant demand for public witnessing. Adopt Tessera tiles and witness networks.
