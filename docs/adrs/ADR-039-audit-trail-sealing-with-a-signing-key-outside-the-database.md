# ADR-039: Audit trail sealing with a signing key outside the database

**Status:** Accepted — built in S1/session-36 (ARK-40); running in the assessment demo, not in production; amended by ADR-042 (offline export)
**Amended by ADR-042:** verification is no longer only inside our API. `POST /v1/audit/export` writes the trail and every seal to a JSON Lines file, and `pnpm audit:verify-export` checks it offline with `verifyAuditTrail` and `verifyAuditSeals`, against public keys the **auditor** supplies, never those listed in the file. The seal format, keys, sealing and `GET /v1/audit/verify` are unchanged.
**Date:** 2026-12-26 · **Session:** S1/session-36
**Supersedes / amends:** amends ADR-010 (the chain is now checked against signed seals as well as itself)

## Context

ADR-010 made the audit trail a per-tenant SHA-256 hash chain, written in the same transaction as
the change it records, with triggers refusing UPDATE, DELETE and TRUNCATE. That stops the runtime
roles and an honest mistake. It does not stop anyone holding the **table owner's** credentials:
they can switch the triggers off for their own session (`session_replication_role = replica`),
edit a record, recompute every later hash and the chain head, and leave a trail that verifies
perfectly. The chain proves the stored records agree with each other. It cannot prove they are
the records that were written, because everything needed to rebuild it is in the same database.

The integration suite now performs exactly that rewrite (`tests/integration/src/audit-seal.int.spec.ts`):
`verifyAuditTrail` passes on the forged chain.

## Decision

**Seal the chain with a key the database never holds.** A _seal_ is a tenant's chain head
`(seq, hash)` at a moment, signed with Ed25519:

- **Message.** `'ark-prudent/audit-seal/v1\n'` followed by the canonical JSON of
  `{v, tenantId, seq, hash, sealedAt, keyId}`. The domain tag means a seal signature can never be
  replayed as any other signature made with the same key.
- **Keys.** The private key (base64 PKCS#8) is held only by the **worker**
  (`AUDIT_SEAL_PRIVATE_KEY`). The **API** holds only public keys (`AUDIT_SEAL_PUBLIC_KEYS`,
  comma-separated so a rotated-out key keeps verifying the seals it made). A key's id is the first
  16 hex characters of the SHA-256 of its SPKI, so an id cannot be paired with the wrong key.
  `pnpm --filter @ark-prudent/database audit:keygen <file>` writes the private key to a new 0600 file
  and prints the public key.
- **The development key.** Development and test default to a key derived from a published
  constant (`developmentAuditSealKey()`), so every seal made locally, by the tests or by a local
  worker, is one the local API can check. A throwaway key per test run would leave append-only
  seals in the shared local database that nothing could ever verify. Staging and production refuse
  that key by id, in the worker and in the API, since anyone can sign with it.
- **Sealing.** Every five minutes (`AUDIT_SEAL_INTERVAL_MS`) the worker asks
  `prudent_audit_heads_to_seal(limit)` for the heads ahead of their tenant's last seal, signs each
  and stores it with `prudent_record_audit_seal(...)`. Each seal is **logged with its signature as
  soon as it is stored**, so the log is a second copy outside the database even for a run that
  fails later. A head that cannot be sealed is logged and skipped, so one bad tenant cannot stop
  sealing for every other; a batch in which nothing could be stored ends the run.
- **Storage.** `audit_seals` (PK tenant + seq) is append-only by the same trigger pattern as
  `audit_events`. No role inserts into it directly. The two SECURITY DEFINER functions are the
  worker's only access, and `prudent_record_audit_seal` refuses a seal whose `(seq, hash)` is not a
  stored record's, so a seal can only ever attest what is actually there. RLS lets a Prudent
  administrator read their own tenant's seals and nobody else.
- **Verification.** `GET /v1/audit/verify` reads the seals, then the records (in that order: the two
  reads are separate snapshots, and the reverse order lets a seal made between them point past the
  records read, reporting an untouched trail as truncated). It re-walks the chain as before, then
  checks every seal:
  signed by a configured key, signature valid, and the record at its `seq` still has the sealed
  hash. The first failure is reported as the broken entry (`reason: "the record differs from what
was sealed"`, `"a sealed record is missing"`, `"the seal signature does not verify"`, or an
  unknown key). An intact answer now carries `sealing: {configured, seals, sealedThrough, sealedAt,
unsealed}`, and the audit screen shows it in a sentence.
- **Deployed environments refuse to start without it.** The worker needs a valid key of its own with
  sealing on; the API needs at least one public key, and neither accepts the development key. The
  contract's `configured: false` is what the API reports if it ever has no key to check with,
  rather than claiming coverage it did not check.

## What this does and does not protect

| Attack                                                                | Caught?                                                                                                                                                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A runtime role edits or deletes a record                              | Refused outright (ADR-010 triggers, RLS)                                                                                                                                                                                              |
| The table owner rewrites a **sealed** record and recomputes the chain | **Yes**: the seal over it no longer matches                                                                                                                                                                                           |
| The owner truncates the trail below a seal                            | **Yes**: the sealed record is missing                                                                                                                                                                                                 |
| The owner forges a seal                                               | Only with the worker's private key, which the database never holds                                                                                                                                                                    |
| The owner deletes seals as well                                       | Not from the database alone. The worker's log holds every seal with its signature, and a seal count that goes **down** is itself evidence. Shipping that log to a store the database owner cannot write is a deployment step (ARK-30) |
| The owner rewrites entries written **since the last seal**            | No. That window is at most one sealing interval (five minutes by default) and the screen shows its size (`unsealed`)                                                                                                                  |
| Whoever holds both the owner credentials **and** the worker's key     | No. Separating those two secrets is the whole of this design                                                                                                                                                                          |

## Alternatives considered

- **An HMAC with a shared secret.** It is cheaper, but the API would have to hold the secret to check a
  seal, and anyone who can check could also forge. Asymmetric keys separate the two.
- **Anchoring heads in an external transparency log or a public chain.** This is stronger against an
  attacker who holds every secret, but it brings a third-party dependency and network calls into a
  demo deployment. The seal format is the natural thing to anchor later; nothing here prevents it.
- **Signing every record.** This needs one signature per write on the request path, and it still
  needs the key in the API. Sealing heads costs one signature per tenant per interval, off the
  request path.

## Consequences

- One new table, two SECURITY DEFINER functions (owned by the deployer, executable by
  `prudent_worker` only), one worker job, two configuration variables and one CLI.
- The worker's private key is a new production secret, and ARK-30 must provision it. Rotating it means
  adding the new public key to the API **first**, then switching the worker.
- `AuditVerification`'s intact branch gains `sealing`. This is an additive contract change; the
  only consumers are our portals, updated in the same session.
