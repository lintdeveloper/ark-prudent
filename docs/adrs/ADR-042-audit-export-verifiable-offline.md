# ADR-042: The audit trail is exported as a file an auditor verifies offline, with keys the auditor supplies

**Status:** Accepted — built in S1/session-44; running in the assessment demo, not in production
**Date:** 2026-12-26 · **Session:** S1/session-44
**Supersedes / amends:** amends ADR-039 (verification no longer happens only inside our API; the seal
format and keys are unchanged)

## Context

ADR-010 chains every audit record to the one before it, and ADR-039 seals each tenant's chain head
with an Ed25519 key the database never holds. Both are checked by `GET /v1/audit/verify`, which
runs inside our API, against our database, with the public keys our deployment configures. An
external auditor could see that answer but not reproduce it. To believe it, they had to trust:

- the API code that computed it;
- the database it read;
- the key list it was configured with.

Those are exactly the things an audit is meant to check. The security foundation listed the
offline export as an open gap.

## Decision

### 1. An export endpoint, for Prudent administrators only

`POST /v1/audit/export` returns the caller's tenant's whole trail and every seal as one file.

- **Who.** `@RequireRoles('prudent_admin')` and `requirePrudentAdmin(member)` in the handler: the
  same authorization as `GET /v1/audit` and the audit page. Every other role, and every investor
  and investee, is refused 403. The tenant comes only from the token, as everywhere else.
- **Why a POST.** The export writes: it appends an `audit.exported` record to the trail, holding
  `byUserId`, `format` and `version`. A GET with a side effect could be set off by a link from
  another site. The portal's form post is checked as coming from the portal (§4).
- **Its own record first, committed on its own.** The `audit.exported` record is appended in a
  short transaction of its own, which commits before anything is read. The tenant's chain-head
  lock (ADR-010) is held for that one append, never while the file is assembled, so the tenant's
  audited writes carry on during an export.
- **Then a closed range, a page at a time.** Seals, then records with `seq <= own.seq`, are read
  1,000 at a time (`readAuditTrailPage`), **each page in its own short transaction**, scoped as the
  caller (RLS, and the administrator check, on every step). The trail is append-only, so that range
  cannot change between pages; a record written meanwhile has a higher `seq` and is simply not in
  the file. No transaction grows with the trail, so a long trail does not run into Prisma's 10 s
  interactive-transaction timeout. The file ends at its own record.
- **Built in memory, then sent.** The cost is memory proportional to the trail: about 0.5 KB a
  record, so about 5 MB for 10,000 records. Streaming the pages straight to the response would
  remove it and is the change to make if a tenant's trail grows into the hundreds of thousands.
- **Byte-canonical.** Every time in the file is written exactly as `toISOString()` writes it
  (`YYYY-MM-DDTHH:mm:ss.sssZ`), and the verifier refuses any other spelling of the same instant.
- **The response.** It is a download, not the ADR-024 envelope, following the evidence-content
  route:
  - `Content-Type: application/x-ndjson; charset=utf-8`;
  - `Content-Disposition: attachment; filename*=UTF-8''audit-export-<tenant id>-<UTC date>.jsonl`;
  - `X-Content-Type-Options: nosniff`;
  - `Cache-Control: private, no-store`.

  The file name uses the tenant id rather than its name, because a name can change and would need
  escaping. The id is also what the file and every hash contain.

### 2. The format: JSON Lines, one object per line

| Line             | Holds                                                                                                                                                                                                                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 `header`       | `format: "ark-prudent/audit-export"`, `version: 1`, `tenantId`, `exportedAt`, `exportedBy.userId`. `hashing`: SHA-256, record version 1, the canonicalisation in words, and the genesis hash. `sealing`: Ed25519, message version 1, and the domain tag. `keys`: the API's configured public keys with their ids. The keys are **information only** (§3) |
| 2 … N+1 `record` | `seq`, `id`, `eventType`, `payload`, `recordedAt`, `prevHash`, `hash`. These are exactly the fields the hash covers, plus the hash. `tenantId` comes from the header; the hash covers it, so a header naming another tenant breaks record 1                                                                                                              |
| `seal` …         | `seq`, `hash`, `sealedAt`, `keyId`, `signature`: exactly what the ADR-039 signature covers, with `tenantId` taken from the header                                                                                                                                                                                                                        |
| last `end`       | `records`, `seals`, and `head: {seq, hash}`, the chain head at export, which is the export's own record                                                                                                                                                                                                                                                  |

**Why JSON Lines rather than one JSON document:**

- **Truncation is visible.** A file cut short in transfer lacks its `end` line and is refused as
  unchecked. A cut JSON document is just invalid JSON, and an editor or a lenient parser might "fix"
  it.
- **A tamper locates to a line.** The verdict names both the `seq` and the line number, so an
  auditor can see the altered record with `sed -n <line>p`.
- **It can be built page by page,** with no need to hold a document tree.
- **Ordinary tools read it**: `jq -c 'select(.type=="record")'`, `grep`, `wc -l`.

The zod schemas for every line are in `@ark-prudent/contracts` (`audit-export.ts`). Building
(`buildAuditExport`) and parsing (`parseAuditExport`) live together in
`packages/database/src/audit-export.ts`, so the writer and the reader cannot disagree.

### 3. The offline verifier and its trust model

The command is `pnpm audit:verify-export <file> --public-key <base64 SPKI> [--public-key …]`, in
`packages/database/src/cli/audit-verify-export.ts`.

- **What it checks, in order:**
  1. every line is well formed, and records come before seals;
  2. the chain, using `verifyAuditTrail`, the function `GET /v1/audit/verify` uses. Each record is
     hashed over its payload **exactly as `JSON.parse` returned it**; the schema only validates.
     (zod's record schema drops a `__proto__` key that `JSON.parse` keeps as an own key and that
     the online hash covers, because the API reads jsonb through `JSON.parse` too. Hashing the
     schema's copy let such a key be added to a sealed record unnoticed; found in review);
  3. every seal, using `verifyAuditSeals`, with **only the keys passed on the command line**;
  4. the `end` line's counts and head, which is what catches a record removed from the end of the
     file;
  5. that the last record is the export's own `audit.exported` entry, by the user the header names,
     written at the `exportedAt` the header names;
  6. how far the seals reach (below).

  The online and the offline check call the same two functions, so they cannot drift apart.

- **No database, no network, no configuration.** The verifier and the modules it runs on may
  import, at run time, only each other, `@ark-prudent/contracts` and Node built-ins.
  dependency-cruiser enforces this (`offline-verifier-needs-no-database`). The e2e runs the built
  verifier with an environment that holds only `PATH`.
- **Exit codes:**

  | Code | Meaning                                                                                                                                                                                                                                                                                                                              |
  | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | 0    | Verified: intact, and sealed up to the export's own record, or with at most `--max-unsealed N` records (default 0) after the last seal. It prints `Chain intact through seq N` and `Sealed through seq M at T`                                                                                                                       |
  | 1    | Broken. It prints `BROKEN at seq S, line L: <reason>` for the first failure: a record changed, reordered or removed, a seal that does not verify, a seal by a key the auditor did not pass, or an `end` line that disagrees                                                                                                          |
  | 2    | Not checked, or **not fully verified**: bad usage, an unreadable file, a file cut short, not this format or version, **no key passed**, **no seals** on a trail of more than one record, or more records after the last seal than `--max-unsealed` allows (it names the sealed-through seq and how many records nothing vouches for) |

- **The trust model.** A key is trusted only when the auditor passes it. The keys in the header
  are never trusted:
  - Anyone able to rewrite the records (the owner of ADR-039) can also generate a key pair, sign
    new seals with it and list its public key in the file. A verifier that took keys from the file
    would accept that forgery.
  - The auditor must therefore obtain Prudent's seal public key **out of band**: from Prudent
    directly, from a deployment record, or from an earlier export they have already checked.
  - The file's keys are compared and reported, never used. A listed key the auditor did not pass
    is a warning. A listed key whose id is not its fingerprint is a warning. A seal by a key the
    auditor did not pass breaks the file, and the message says when the file lists that key.
  - With **no** key passed, the verifier still checks the chain and says it is intact, but exits 2
    `NOT VERIFIED`. The chain alone cannot catch the rewrite ADR-039 exists for, and the
    integration test performs that rewrite to show it.
  - Passing the published development key (ADR-039) is allowed, because the tests need it. It is
    flagged as a key anyone can sign with.

### 4. The portal

The admin portal's audit page has an **Export for an auditor** card. Its **Download export** button
is a form post to the portal route `POST /audit/export` (`auditExportHandler`).

- **Origin.** The route refuses a post whose `Origin` is not the portal, with the same check every
  other portal form post makes (ADR-018).
- **Fetching.** It fetches the file from the API with the signed-in person's session and serves it
  as a sandboxed attachment, like evidence.
- **A refusal.** A person the API refuses gets a 403.
- **The note.** The card says how to verify the file and that the public key must be given
  separately.

- **What a seal reaches.** Seals vouch only for records up to the last seal. A file whose LATER
  seals were removed (and its `end` line adjusted) is indistinguishable, offline, from one whose
  later seals were never made. So "sealed through seq M" is only as good as M: the verifier never
  calls a file VERIFIED while more than `--max-unsealed` records follow the last seal, and it tells
  the auditor to compare that last seal (seq, hash, time) with a copy Prudent published or sent
  earlier, which is how removed seals are caught.

## What this does and does not prove

| Question                                                                     | The export answers it?                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Were sealed records changed after sealing, by anyone, our API included?      | **Yes**, offline, given the right public key                                                                                                                                                                                                        |
| Were records reordered, removed or inserted?                                 | **Yes**: the chain breaks, or the `end` line disagrees                                                                                                                                                                                              |
| Was the file altered or cut short after download?                            | **Yes**: broken (exit 1) or not checked (exit 2)                                                                                                                                                                                                    |
| Are records written **after the last seal** genuine?                         | **No.** They are only as trustworthy as whoever made the file. The verdict says how many there are. Sealing runs every five minutes, so asking for the export a few minutes after the last write leaves only the export's own record unsealed       |
| Were seals removed from the file (or the database), the `end` line adjusted? | **Not as tampering.** The result is "not fully verified" (exit 2), naming how far the remaining seals reach and how many records nothing vouches for. Comparing the last seal with a copy Prudent gave you earlier is what shows seals were removed |
| Was the whole tail after a seal dropped, by someone able to re-export?       | **No**, because a re-made file can end anywhere after the last seal. A later export from the same tenant, or the worker's seal log (ADR-039), shows it                                                                                              |
| Is the key the auditor passed really Prudent's?                              | Outside this design: it is the out-of-band step above                                                                                                                                                                                               |

## Alternatives

- **One JSON document.** It is simpler to read with one `JSON.parse`. But truncation becomes a parse
  error rather than a clear verdict, a tamper cannot be located by line, and the whole document must
  be built as a tree. Rejected for the reasons in §2.
- **Trusting the keys in the file, or trust on first use.** This is convenient, but it defeats the
  point: the forger controls the file. Rejected (§3).
- **A GET.** It is simpler for `curl`, but the export writes an audit record, and a GET could be set
  off by a link from another site. Rejected.
- **A standalone verifier with its own hashing code** (Python, or a shell pipeline). It would be
  more independent, but it is a second implementation that can drift from the first, which is the
  failure this ADR is meant to avoid. The header names the algorithm and the canonicalisation in
  words instead, so an auditor who distrusts our code can write their own check from the file
  alone.
- **One transaction for the whole export** (the first build). It gave a consistent cut by holding
  the tenant's chain-head lock, which blocked every audited write the tenant made for as long as
  the export took, and a long trail would hit the 10 s transaction timeout and fail with a 500.
  Replaced in review by committing the export record first and reading the closed range (§1).

## Consequences

- **What was added:**
  - one route, `POST /v1/audit/export`;
  - one event type, `audit.exported`, which parties never see, because it is not in
    `PARTY_ACTIVITY_TYPES`;
  - one CLI, `pnpm audit:verify-export`;
  - one portal route and card;
  - one dependency-cruiser rule.
- **No migration, no new SECURITY DEFINER function, no new role privilege.** The export reads what
  `GET /v1/audit/verify` already reads, as the same role, under the same RLS.
- **Each export grows the trail by one record.** That is the record of who took a copy of the
  audit trail, and it is meant to be there.
- **The auditor needs this repository at a matching version, and Node 24, to run the verifier.**
  The format is documented well enough to reimplement, but no single-file bundle of the verifier
  is published.
- **Deliberately not built:**
  - publishing Prudent's seal public key somewhere an auditor can fetch it (for example a
    `.well-known` document or signed correspondence). That is an operational step for ARK-30;
  - a single-file bundle of the verifier;
  - streaming for very large trails;
  - an export of a `seq` range.

## Verification

- **Unit, verifier** (`packages/database/src/audit-export.spec.ts`, 65 tests):
  - every field of four records tampered in turn breaks at that `seq`;
  - so does the owner's rewrite with every later hash recomputed;
  - swapping, removing and tail-removing records each break;
  - a forged signature, a moved seal, the wrong key, and a key listed only in the file are each
    refused;
  - a truncated file, an empty one, or the wrong version is "not checked";
  - a `__proto__` key added to a sealed record breaks it, and a `__proto__` key the trail really
    holds verifies as it does online;
  - a header `exportedAt` that is not the export record's time breaks it, and a time not in
    `toISOString()` form is refused;
  - every seal removed, or only the later ones, is never VERIFIED: exit 2, "not fully verified";
  - each CLI exit code is checked.
- **Unit, handler:** it commits its own record before reading anything, reads in later
  transactions, records the export, and refuses an analyst, a verifier, and an investor
  organization's admin before writing anything.
- **Integration** (`tests/integration/src/audit-export.int.spec.ts`, real Postgres as `prudent_app`):
  - a paged export verifies offline;
  - the export is in the trail after commit;
  - an audited write made while an export is paused inside a page read completes at once, and is
    not in the file;
  - the table owner's rewrite of a sealed record is reported, while a chain-only check passes.
- **E2E** (`tests/e2e/src/audit-export.e2e.spec.ts`, built API, worker, admin portal and verifier):
  - the worker seals, the admin downloads, and the built verifier exits 0;
  - one byte changed exits 1 at the right `seq` and line, and a cut file exits 2;
  - with no key the verifier exits 2, and with another key it exits 1;
  - the analyst, verifier, investor and investee get 403, and an anonymous caller 401;
  - through the portal, the export verifies, and a post from another site or with no origin is
    refused.
- **Injection:** each guard was removed and its test went red, then it was restored:
  - trusting the file's keys turned 5 tests red;
  - not checking seals turned 8 red;
  - dropping the exporter check turned 1 red;
  - the CLI exiting 0 with no key turned 1 red;
  - dropping the handler's admin check turned 1 red;
  - dropping the portal's origin check together with the API's role guard turned the two e2e
    refusal tests red;
  - a runtime import of `client` or `outbox` from the verifier fails `pnpm boundaries`;
  - from review: hashing the schema's payload instead of the parsed one turned 2 red; dropping the
    `exportedAt` check turned 1 red; treating unsealed records as VERIFIED turned 3 red (dropping only the no-seals rule, 1); accepting any ISO 8601 time instead of the `toISOString()` form turned 1 red; appending
    the export record in the same transaction as the reads turned the integration "does not hold
    the chain head" test and the handler's ordering test red.
