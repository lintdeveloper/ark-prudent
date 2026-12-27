# ADR-026: Monitoring reports are reviewed by a second person, never changed once published, and backed by hashed evidence

**Status:** Accepted — built in S1/session-10 and merged to develop (PR #5); running in the assessment demo, not in production; amended by ADR-032; `contributors` in the response (S1/session-23, PR #65)
**Extended in S1/session-23 (merged in PR #65):** the report response now carries `contributors` (§2), so a portal can withhold "Publish" from them rather than let the API refuse it. No change to who is recorded or to the rule.
**Portal screens built in S1/session-26 (not merged):** editing a draft, findings, evidence upload and download, and corrections, in the admin portal; findings and evidence downloads in the investor and investee portals (ADR-018 §5).
**Extended in S1/session-26 (not merged):** `PATCH /v1/reports/:id` takes an optional `expectedUpdatedAt`, the `updatedAt` the caller last read; if the report has changed since, the update is refused `report_changed` (409) and nothing is written. Compared under the row lock the update already takes, so two editors' read-change-write cannot overwrite each other. Optional, so existing callers are unaffected.
**Amended by ADR-032:** evidence may live in a private S3-compatible bucket, Cloudflare R2 deployed — the §Deployment constraint holds only for `EVIDENCE_STORAGE=disk`, still the default.
**Date:** 2026-12-28 · **Session:** S1/session-10
**Supersedes / amends:** — Builds on ADR-023 (record-level access) and ADR-025 (aggregates whose
events are the audit entries).

## Context

- The assessment's workflow steps 3 to 7 are a monitoring visit, evidence, a report, verification
  and publication; acceptance checks A3 and A8 require that a report is visible to the investor only
  once published, and that evidence is attached to it. Alpha's sample report (sesame, 80 t verified
  against 100 t expected) is the scenario the tests follow.
- Research for this session (notes kept with the session, sources below) gave the rules practitioners
  actually work to:
  - **ISO/IEC 17020:2012 §7.4** (inspection bodies): a report states the date of inspection, the
    item, the results and who authorised it; a corrected report is a **new report that identifies the
    one it replaces** (§7.4.5), never an edit. [P]
  - **MHRA GxP data integrity guidance (2018) §6.13 to §6.15**: who, what, when and **why** for every
    change; the original stays readable. [P]
  - **Maker-checker** in banking software (Oracle FLEXCUBE documentation): the initiator **cannot
    authorise their own request even when they hold the checker role**; a checker can send an item back
    **with remarks**, which is distinct from rejecting it. [P]
  - **Stock-monitoring reports** (Control Union) cover quantity, condition and storage risk and go to
    every party to the agreement. [S]
  - **Evidence**: EXIF dates are easy to edit and messaging apps strip GPS, so capture time and
    location must say whether the device recorded them or a person typed them. A SHA-256 at upload is
    the floor; signed provenance (C2PA) is later work. [S]
  - **NDPA 2023**: personal data includes data identifying a person by location (s.65) [P], so a
    GPS-tagged photo of a sole trader's premises is likely personal data [I]. Processing must be
    limited to the minimum necessary and kept secure, with integrity protected (s.24(1)(c), (f) and
    s.24(2)) [P].
- The owner chose to keep evidence on the server's disk for now and add a private bucket later.

## Decision

1. **A report is an aggregate** (`MonitoringReport`, ADR-025) with the lifecycle
   `draft → submitted → (draft again, with remarks) → published → superseded`. Evidence is an entity
   inside it; returns are append-only records.
2. **Four eyes, by person.** Everyone who drafts, edits, attaches evidence to or submits a report is
   recorded as a contributor. The publisher must be a Prudent admin or verifier **and not a
   contributor**. The aggregate refuses with `403 maker_checker_required`; a database `CHECK`
   (`monitoring_reports_four_eyes`) refuses the same row if the service is ever bypassed. The
   database also keeps the contributor list complete, so that check means what it says: the submitter
   must be a contributor (`monitoring_reports_submitter_contributed`), and evidence is refused unless
   its uploader is one (trigger `monitoring_evidence_uploader_contributed`).
   The list is returned to Prudent as `contributors` (people, in the order they first contributed;
   S1/session-23) and is empty for investors and investees. Unlike the return remarks, no database
   policy hides it: it is a column of a report row they may read once published, so the read query
   withholds it (`report-read.ts`), and any new read path must do the same.
3. **Publishing is an attestation**: the publisher states `issuesFound` (true or false), recorded with
   who and when.
4. **Returning requires remarks.** They are visible to Prudent only (row-level security).
5. **Never edited once submitted.** A trigger allows only the transitions above, refuses content
   changes outside a draft, and keeps identity, provenance and the publisher's attestation fixed.
   Reports, evidence and returns cannot be deleted or truncated.
6. **Amendments are revisions.** A correction is a new report with the same readable reference
   (`PMR-YYYY-NNNN`, allocated per tenant under an advisory lock), the next revision number, the id of
   the report it supersedes and a required reason. Publishing it supersedes the original in the same
   database transaction; the database refuses to mark a report superseded unless a published amendment
   names it. A report can be amended once (`409 report_already_amended`); further
   corrections amend the latest revision.
7. **Findings** are structured: category, severity, note, and declared versus verified quantity with a
   unit. The report holds the verified volume that later sessions compare with the expected volume.
8. **Evidence** is a PDF, JPEG, PNG or WebP of at most 10 MB, **recognised by its first bytes** (the
   client's content type and file name are not trusted; `415 unsupported_media_type`, `413
payload_too_large`). It is stored **by SHA-256** under `EVIDENCE_DIR/<tenant>/<aa>/<sha256>` through
   an `EvidenceStorage` port, written to a temporary file and renamed into place, and **re-hashed on
   every read**: a file changed on disk is refused, not served. The temporary file is flushed to disk
   before the rename, and uploading the same bytes again replaces a damaged copy. File names are
   decoded as UTF-8. Capture time and GPS are optional, and
   each carries its source (`device` or `entered`). Downloads are always attachments with `nosniff`
   and `no-store`.
9. **Visibility**: Prudent staff see every report; an investor or investee sees `published` and
   `superseded` reports on transactions it can see (ADR-023), and nothing else exists for them (404).
   Enforced in the query and again by row-level security.
10. **Every step is an audit entry** from the aggregate's domain events: `monitoring_report.drafted`,
    `edited`, `evidence_added`, `submitted`, `returned`, `published`, `superseded`.

## Alternatives

| Option                                                 | Verdict                                                                                                                 |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Four eyes by role (analyst writes, verifier publishes) | Rejected: an admin holds both roles and could publish their own work; the standard is a different **person**            |
| Edit a published report in place with history          | Rejected: readers who saw the old version could not tell it changed; ISO 17020 requires a new report naming the old one |
| Private object storage now                             | Deferred by the owner: one more service to run this week. The port makes it a new adapter, not a change to callers      |
| Trust the uploaded content type                        | Rejected: a renamed executable would be stored and served as `photo.jpg`                                                |

## Consequences

- Easier: an investor can trust that what they read was checked by someone other than its author and
  has not changed since; a correction is visible as a correction, with its reason.
- Harder: a typo in a published report needs a full amendment and a second reviewer. That is the point.
- **Deployment constraint:** evidence lives on one machine's disk, so the API must run as **one
  instance with a persistent volume** at `EVIDENCE_DIR` until the bucket adapter exists. Bytes stored by
  a request whose database transaction then fails stay on disk unreferenced; they are harmless and
  reused if the same file is uploaded again, and are not cleaned up.
- **Known gap:** returning a report to draft is not tied to a return record by the database (the
  remarks are written after the status change); the API always writes both in one transaction.
- **Deliberately not built:** alerts raised from findings (next session: the procurement shortfall
  alert, A2), recommendations, report PDFs, virus scanning, image re-encoding to strip metadata, signed
  provenance (C2PA), and retention and erasure rules for evidence (NDPA). (The portal screens were
  not built here; they came in S1/session-26.)
- A monitor that holds no custody is not a collateral manager, but the SEC's May 2026 circular on
  registering collateral managers should be checked with counsel before Prudent ever controls releases.

## Verification

- Unit (`monitoring-report.aggregate.spec.ts`, `content-type.spec.ts`,
  `local-disk-evidence-storage.spec.ts`): the lifecycle, four eyes for each kind of contributor,
  remarks required, amendment rules, byte sniffing, path safety and the hash re-check. Removing the
  four-eyes check, the submitter-as-contributor rule, the remarks check, the hash re-check or the WebP
  marker check each fails a test.
- Integration (`monitoring-reports.int.spec.ts`, as `prudent_app` with no WHERE clauses): drafts are
  invisible outside Prudent; returns are Prudent-only; four eyes by `CHECK` (dropping the constraint
  fails the test); the submitter and uploader must be contributors; supersession needs a published
  amendment; refused transitions; no change after publication; evidence on drafts only; no delete or truncate even as the table owner; amendment chaining. Each of
  the new database guards was proven by removing it in a rolled-back transaction and seeing the
  write succeed.
- E2E (`reports.e2e.spec.ts`, the built API over HTTP): the Alpha visit from draft to Investor A,
  including the return with remarks, `maker_checker_required`, the audit sequence and a download whose
  SHA-256 matches; Investor B and another tenant get 404; 413 and 415; amendment and supersession.

## Sources

- ISO/IEC 17020:2012 §7.3, §7.4: https://law.resource.org/pub/us/cfr/ibr/inc/iec/iec.17020.2012.pdf
- MHRA GxP Data Integrity Guidance (2018): https://assets.publishing.service.gov.uk/government/uploads/system/uploads/attachment_data/file/687246/MHRA_GxP_data_integrity_guide_March_edited_Final.pdf
- Oracle maker-checker: https://docs.oracle.com/cd/F35490_01/html/Lease_Servicing_User_Guide/Transaction_Authorization.htm
- Control Union stock monitoring: https://nl.controlunion.com/en/service/collateral-management/stock-monitoring-agreement/
- Nigeria Data Protection Act 2023: https://www.dataguidance.com/sites/default/files/data_protection_act_2023.pdf
- SEC Nigeria circular, 11 May 2026: https://sec.gov.ng/for-investors/keep-track-of-circulars/circular-on-mandatory-registration-of-collateral-management-companies-warehouse-operators-and-warehouses/
