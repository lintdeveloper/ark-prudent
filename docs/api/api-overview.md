# API overview (prudent-platform)

**Status:** S1/session-15. Built: health; authentication (sign-in, sign-out, password reset, invitations); the response envelope; the first business milestone (organizations, memberships, transactions, investor access grants, principal repayments and exposure); monitoring reports with evidence and four-eyes publication (ADR-026); risk alerts, recommendations and verified metrics (ADR-027); commodity prices and valuation (ADR-028); milestones (ADR-030); and organization profiles and transaction corrections and amendments (ADR-031). **Not built:** the portal screens for monitoring, alerts, prices and milestones.

## Resources

Every `/v1` business route resolves the caller as **session → login (`auth_user`) → user → active membership → organization** from the database on every request (ADR-013, ADR-023). No route accepts an organization id to scope by. A record the caller may not see is a **404**, not a 403, so its existence does not leak.

| Method and path                                                             | Roles                                       | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                         | Responses                                                                                                                                                                |
| --------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /health/live`                                                          | public                                      | The process is up. Never touches dependencies                                                                                                                                                                                                                                                                                                                                                                                   | 200 `HealthStatus`                                                                                                                                                       |
| `GET /health/ready`                                                         | public                                      | The instance can serve traffic (PostgreSQL reachable within 2 s)                                                                                                                                                                                                                                                                                                                                                                | 200 or 503 `HealthStatus`                                                                                                                                                |
| `POST /v1/auth/sign-in`                                                     | public, rate-limited                        | Email and password → a session token (`data.token`)                                                                                                                                                                                                                                                                                                                                                                             | 200 `Session` · 400 · 401 `invalid_credentials` · 429                                                                                                                    |
| `POST /v1/auth/sign-out`                                                    | any valid session (even a suspended member) | Ends this session now                                                                                                                                                                                                                                                                                                                                                                                                           | 200 · 401                                                                                                                                                                |
| `POST /v1/auth/password-reset`                                              | public, rate-limited                        | Emails a reset link; the same answer for any email                                                                                                                                                                                                                                                                                                                                                                              | 200 · 400 · 429                                                                                                                                                          |
| `POST /v1/auth/password-reset/confirm`                                      | public, rate-limited                        | Sets the new password and **ends every session**                                                                                                                                                                                                                                                                                                                                                                                | 200 · 400 · 410 `reset_link_unavailable` · 429                                                                                                                           |
| `POST /v1/invitations`                                                      | `prudent_admin`                             | Invite a person to an organization with a role; the worker emails the link                                                                                                                                                                                                                                                                                                                                                      | 201 `Invitation` · 400 · 404 · 409 `already_member`, `invitation_pending` · 422 `role_mismatch_type`, `invalid_party`                                                    |
| `GET /v1/invitations?status=`                                               | `prudent_admin`                             | Invitations, newest first, paged; `status` = pending, accepted, revoked, expired                                                                                                                                                                                                                                                                                                                                                | 200 `Invitation[]`                                                                                                                                                       |
| `POST /v1/invitations/:id/resend`                                           | `prudent_admin`                             | New link and 72 h; the old link dies. Also revives an expired invitation                                                                                                                                                                                                                                                                                                                                                        | 200 `Invitation` · 404 · 409 `invitation_not_pending`                                                                                                                    |
| `POST /v1/invitations/:id/revoke`                                           | `prudent_admin`                             | The link dies                                                                                                                                                                                                                                                                                                                                                                                                                   | 200 `Invitation` · 404 · 409 `invitation_not_pending`                                                                                                                    |
| `POST /v1/invitations/lookup`                                               | public, rate-limited                        | What the link is for (body `{token}`, never a URL)                                                                                                                                                                                                                                                                                                                                                                              | 200 `InvitationPreview` · 410 `invitation_unavailable`                                                                                                                   |
| `POST /v1/invitations/accept`                                               | public, rate-limited                        | Set a password; creates the login, user and membership in one transaction, then signs in                                                                                                                                                                                                                                                                                                                                        | 200 `Session` · 400 · 409 `already_member` · 410                                                                                                                         |
| `GET /v1/me`                                                                | any authenticated                           | The caller's user, organization and role, **from the database**                                                                                                                                                                                                                                                                                                                                                                 | 200 `Me` · 403 `membership_required`, `membership_inactive`                                                                                                              |
| `GET /v1/organizations?type=&status=`                                       | any authenticated                           | Organization profiles. Prudent: every organization. Others: their own plus counterparties on visible transactions. Filter by `type` and `status` (`active`, `suspended`, `archived`)                                                                                                                                                                                                                                            | 200 `OrganizationProfile[]`, paged · 400                                                                                                                                 |
| `GET /v1/organizations/:id`                                                 | any authenticated                           | One organization, same visibility                                                                                                                                                                                                                                                                                                                                                                                               | 200 `Organization` · 404                                                                                                                                                 |
| `GET /v1/organizations/:id/memberships`                                     | Prudent staff                               | Who belongs to an organization                                                                                                                                                                                                                                                                                                                                                                                                  | 200 `Membership[]` · 403 · 404                                                                                                                                           |
| `POST /v1/memberships/:id/suspend`, `/reactivate`, `/end`                   | `prudent_admin`                             | Suspend, reactivate or end a membership, with a reason (ADR-032). Suspending or ending revokes the person's sessions. Ended is final. Never your own; never the last active Prudent administrator                                                                                                                                                                                                                               | 200 `Membership` · 400 · 403 · 404 · 409 `membership_ended`, `membership_status_unchanged`, `membership_self_change`, `membership_last_admin`                            |
| `PATCH /v1/memberships/:id`                                                 | `prudent_admin`                             | Change a member's role, with a reason; the role must belong to the organization's type (ADR-032)                                                                                                                                                                                                                                                                                                                                | 200 `Membership` · 400 · 403 · 404 · 409 (as above)                                                                                                                      |
| `POST /v1/organizations`                                                    | `prudent_admin`, `prudent_analyst`          | Record an investee or investor (ADR-031): name, trading name, country, CAC `registrationType` + `registrationNumber` (required for a Nigerian investee), tax ID, address, contact, commodities (investee only). A look-alike name is held until `confirmDuplicate: true`                                                                                                                                                        | 201 `OrganizationProfile` · 400 · 403 · 409 `organization_possible_duplicate`, `registration_taken`                                                                      |
| `PATCH /v1/organizations/:id`                                               | `prudent_admin`, `prudent_analyst`          | Edit the profile with a required `reason`; the audit keeps each old value. A changed name, registration or country clears the verification                                                                                                                                                                                                                                                                                      | 200 · 400 · 403 · 404 · 409 `organization_archived`, `registration_taken`                                                                                                |
| `PATCH /v1/organizations/:id/contact`                                       | all five roles, own organization only       | A member keeps its own contact details (name, email, phone) current; nothing else                                                                                                                                                                                                                                                                                                                                               | 200 · 400 · 403 (another organization) · 404 · 409 `organization_archived`                                                                                               |
| `POST /v1/organizations/:id/verify`                                         | `prudent_admin`, `prudent_analyst`          | Record that the company was checked against the register, with a `reference` to where the check is filed                                                                                                                                                                                                                                                                                                                        | 200 · 400 · 403 · 404 · 409 `organization_archived`                                                                                                                      |
| `POST /v1/organizations/:id/suspend`, `/reactivate`, `/archive`             | `prudent_admin`                             | With a required `reason`. Suspended: no new transactions, members refused. Archived: read-only for good, only when nothing it is party to is still owed                                                                                                                                                                                                                                                                         | 200 · 400 · 403 · 404 · 409 `organization_status_unchanged`, `organization_archived`, `organization_has_outstanding_principal`                                           |
| `POST /v1/transactions`                                                     | `prudent_admin`, `prudent_analyst`          | Create a transaction **and** the financing investor's access grant, plus an audit entry, in one database transaction                                                                                                                                                                                                                                                                                                            | 201 `Transaction` · 400 `validation_failed` · 409 `reference_taken` · 422 `invalid_party`                                                                                |
| `GET /v1/transactions`                                                      | all five roles                              | Prudent: the whole book. Investor: transactions it holds an active grant for, plus closed ones whose grant ended by the closure (read-only, ADR-033). Investee: its own                                                                                                                                                                                                                                                         | 200 `Transaction[]`                                                                                                                                                      |
| `GET /v1/transactions/:id`                                                  | all five roles                              | One transaction, same visibility                                                                                                                                                                                                                                                                                                                                                                                                | 200 `Transaction` · 404                                                                                                                                                  |
| `GET /v1/transactions/:id/access-grants`                                    | all five roles                              | Who has contractual access, and how it ended (`endKind`). An investor sees only its own grant                                                                                                                                                                                                                                                                                                                                   | 200 `AccessGrant[]` · 404                                                                                                                                                |
| `POST /v1/transactions/:id/amendments`                                      | `prudent_admin`, `prudent_analyst`          | Change terms as a `correction` (with `reason`) or an `amendment` (with `amendmentReference` and `effectiveDate`). Every changed term is recorded old and new (ADR-031)                                                                                                                                                                                                                                                          | 201 `{ transaction, amendment }` · 400 · 403 · 404 · 409 `transaction_term_locked` · 422 `transaction_transfer_not_supported`                                            |
| `GET /v1/transactions/:id/amendments`                                       | all five roles                              | The corrections and amendments to a visible transaction, in order                                                                                                                                                                                                                                                                                                                                                               | 200 `TransactionAmendment[]`, paged · 404                                                                                                                                |
| `GET /v1/transactions/:id/activity`                                         | all five roles                              | The transaction's history from the audit trail, with each actor's name; internal ids stripped (ADR-032)                                                                                                                                                                                                                                                                                                                         | 200 `ActivityEntry[]` · 404                                                                                                                                              |
| `GET /v1/transactions/:id/repayments`                                       | all five roles                              | The repayment ledger of a visible transaction                                                                                                                                                                                                                                                                                                                                                                                   | 200 `Repayment[]` · 404                                                                                                                                                  |
| `POST /v1/transactions/:id/repayments`                                      | `prudent_admin`, `prudent_analyst`          | Record a principal repayment                                                                                                                                                                                                                                                                                                                                                                                                    | 201 `RecordedRepayment` · 200 replay (header `Idempotent-Replayed: true`) · 409 `reference_taken` · 409 `transaction_closed` · 422 `repayment_exceeds_outstanding` · 404 |
| `POST /v1/transactions/:id/close`                                           | `prudent_admin`                             | Close a transaction with `{reason}` (1–500 characters) once no principal is outstanding and no milestone, draft or submitted report, or recommendation is open. Ends the investor's access in the same database transaction (`endKind: transaction_closed`) and records `transaction.closed` and `access_grant.ended`. Afterwards nothing new is recorded under it; open alerts can still be acknowledged or resolved (ADR-033) | 200 `Transaction` · 400 · 403 · 404 · 409 `transaction_principal_outstanding` · 409 `transaction_open_work` · 409 `transaction_closed`                                   |
| `GET /v1/portfolio/exposure`                                                | `investor`, `investee`                      | The caller's own exposure, per transaction and in total                                                                                                                                                                                                                                                                                                                                                                         | 200 `PortfolioExposure`                                                                                                                                                  |
| `GET /v1/book/exposure`                                                     | Prudent staff                               | The whole book, in total and per investor                                                                                                                                                                                                                                                                                                                                                                                       | 200 `BookExposure`                                                                                                                                                       |
| `POST /v1/transactions/:id/reports`                                         | `prudent_admin`, `prudent_analyst`          | Draft a report; with `supersedesReportId` and `amendmentReason`, amend a published one (next revision, same reference)                                                                                                                                                                                                                                                                                                          | 201 `MonitoringReport` · 400 · 404 · 409 `report_not_amendable`, `report_already_amended`                                                                                |
| `GET /v1/transactions/:id/reports`                                          | all five roles                              | Reports on a visible transaction, paged. Outside Prudent: published and superseded only                                                                                                                                                                                                                                                                                                                                         | 200 `MonitoringReport[]` · 404                                                                                                                                           |
| `GET /v1/reports/:id`                                                       | all five roles                              | One report, same visibility. Return remarks are Prudent-only                                                                                                                                                                                                                                                                                                                                                                    | 200 `MonitoringReport` · 404                                                                                                                                             |
| `GET /v1/reports?status=&transactionId=`                                    | all five roles                              | Reports across every transaction the caller can see — the verification queue is `?status=submitted` (ADR-032). Unpublished reports only for Prudent                                                                                                                                                                                                                                                                             | 200 `MonitoringReport[]` (paged) · 400                                                                                                                                   |
| `PATCH /v1/reports/:id`                                                     | `prudent_admin`, `prudent_analyst`          | Change a draft's content; the editor becomes a contributor                                                                                                                                                                                                                                                                                                                                                                      | 200 `MonitoringReport` · 400 · 404 · 409 `report_not_editable`                                                                                                           |
| `POST /v1/reports/:id/evidence`                                             | `prudent_admin`, `prudent_analyst`          | Multipart: `file` (PDF, JPEG, PNG or WebP, ≤ 10 MB, recognised by its bytes), `kind`, optional `capturedAt`+`capturedAtSource`, `latitude`+`longitude`+`locationSource`                                                                                                                                                                                                                                                         | 201 `MonitoringReport` · 400 · 404 · 409 `report_not_editable` · 413 `payload_too_large` · 415 `unsupported_media_type`                                                  |
| `GET /v1/reports/:id/evidence/:evidenceId/content`                          | all five roles                              | The file, as an attachment (`nosniff`, `no-store`); refused if its bytes no longer match the hash                                                                                                                                                                                                                                                                                                                               | 200 bytes · 404                                                                                                                                                          |
| `POST /v1/reports/:id/submit`                                               | `prudent_admin`, `prudent_analyst`          | Send a draft for review; the submitter becomes a contributor                                                                                                                                                                                                                                                                                                                                                                    | 200 `MonitoringReport` · 404 · 409 `report_not_editable`                                                                                                                 |
| `POST /v1/reports/:id/return`                                               | `prudent_admin`, `prudent_verifier`         | Back to draft with required `remarks`                                                                                                                                                                                                                                                                                                                                                                                           | 200 `MonitoringReport` · 400 · 404 · 409 `report_not_submitted`                                                                                                          |
| `POST /v1/reports/:id/publish`                                              | `prudent_admin`, `prudent_verifier`         | Publish with `{ issuesFound }`; never by a contributor. An amendment supersedes the report it replaces. Evaluates the shortfall rule in the same database transaction (ADR-027)                                                                                                                                                                                                                                                 | 200 `MonitoringReport` · 403 `maker_checker_required` · 404 · 409 `report_not_submitted`                                                                                 |
| `GET /v1/alerts`                                                            | all five roles                              | Alerts on transactions the caller can see, newest first, paged; optional `status` and `rule` (`procurement_shortfall`, `adverse_price`, `milestone_overdue`, `manual`)                                                                                                                                                                                                                                                          | 200 `RiskAlert[]`                                                                                                                                                        |
| `GET /v1/alerts/:id`                                                        | all five roles                              | One alert with every observation (one per published report)                                                                                                                                                                                                                                                                                                                                                                     | 200 `RiskAlert` · 404                                                                                                                                                    |
| `GET /v1/transactions/:id/alerts`                                           | all five roles                              | Alerts on a visible transaction, paged                                                                                                                                                                                                                                                                                                                                                                                          | 200 `RiskAlert[]` · 404                                                                                                                                                  |
| `POST /v1/transactions/:id/alerts`                                          | `prudent_admin`, `prudent_analyst`          | Raise an alert from what Prudent saw: `{title, detail, severity}` on an active transaction. Never cleared by a rule; a person resolves it (ADR-032)                                                                                                                                                                                                                                                                             | 201 `RiskAlert` · 400 · 403 · 404 · 409 `transaction_closed`                                                                                                             |
| `POST /v1/alerts/evaluate`                                                  | `prudent_admin`                             | Run the scheduled rules (adverse price, overdue milestone) for the caller's tenant now; the schedule runs them every `ALERT_SWEEP_INTERVAL_SECONDS` (ADR-032)                                                                                                                                                                                                                                                                   | 200 `AlertEvaluation` · 403                                                                                                                                              |
| `POST /v1/alerts/:id/acknowledge`                                           | Prudent staff                               | Take ownership of an open alert, optional `note`                                                                                                                                                                                                                                                                                                                                                                                | 200 `RiskAlert` · 403 · 404 · 409 `alert_not_open`                                                                                                                       |
| `POST /v1/alerts/:id/resolve`                                               | Prudent staff                               | Resolve with a required `reason`; from open, acknowledged or cleared                                                                                                                                                                                                                                                                                                                                                            | 200 `RiskAlert` · 400 · 403 · 404 · 409 `alert_already_resolved`                                                                                                         |
| `POST /v1/transactions/:id/recommendations`                                 | `prudent_admin`, `prudent_analyst`          | Record a recommendation: `title`, `action`, `priority`, `responsibleParty`, `dueDate` (required for the investee), optional `alertId` on the same transaction                                                                                                                                                                                                                                                                   | 201 `Recommendation` · 400 · 403 · 404                                                                                                                                   |
| `GET /v1/transactions/:id/recommendations`                                  | all five roles                              | Recommendations on a visible transaction, with `overdue` computed, paged                                                                                                                                                                                                                                                                                                                                                        | 200 `Recommendation[]` · 404                                                                                                                                             |
| `GET /v1/recommendations?status=&overdue=&responsibleParty=&transactionId=` | all five roles                              | Recommendations across every transaction the caller can see — the late-actions queue is `?status=open&overdue=true` (ADR-032)                                                                                                                                                                                                                                                                                                   | 200 `Recommendation[]` (paged) · 400                                                                                                                                     |
| `POST /v1/recommendations/:id/response`                                     | `investee`                                  | The investee's response, once, while open                                                                                                                                                                                                                                                                                                                                                                                       | 200 `Recommendation` · 400 · 403 · 404 · 409 `recommendation_already_answered`, `recommendation_not_open`                                                                |
| `POST /v1/recommendations/:id/complete`                                     | `prudent_admin`, `prudent_analyst`          | Close as done with a required `note` confirming the action                                                                                                                                                                                                                                                                                                                                                                      | 200 `Recommendation` · 400 · 403 · 404 · 409 `recommendation_not_open`                                                                                                   |
| `POST /v1/recommendations/:id/withdraw`                                     | `prudent_admin`, `prudent_analyst`          | Close as withdrawn with a required `reason`                                                                                                                                                                                                                                                                                                                                                                                     | 200 `Recommendation` · 400 · 403 · 404 · 409 `recommendation_not_open`                                                                                                   |
| `POST /v1/transactions/:id/milestones`                                      | `prudent_admin`, `prudent_analyst`          | Set a milestone: `kind` `procurement` (with `targetVolume`), `repayment` (with `targetAmount`, cumulative principal) or `activity`; `title`, optional `description`, `dueDate` within the transaction's term (ADR-030)                                                                                                                                                                                                          | 201 `Milestone` · 400 · 403 · 404                                                                                                                                        |
| `GET /v1/transactions/:id/milestones`                                       | all five roles                              | Milestones on a visible transaction by due date, each with status and progress computed from verified figures only, paged                                                                                                                                                                                                                                                                                                       | 200 `Milestone[]` · 400 · 404                                                                                                                                            |
| `GET /v1/milestones?status=&kind=`                                          | all five roles                              | Milestones across every visible transaction, paged; `status` is `upcoming`, `overdue`, `achieved` or `cancelled`                                                                                                                                                                                                                                                                                                                | 200 `Milestone[]` · 400                                                                                                                                                  |
| `GET /v1/milestones/:id`                                                    | all five roles                              | One milestone                                                                                                                                                                                                                                                                                                                                                                                                                   | 200 `Milestone` · 404                                                                                                                                                    |
| `PATCH /v1/milestones/:id`                                                  | `prudent_admin`, `prudent_analyst`          | Revise an open milestone (title, description, due date, target) with a required `reason`; the audit keeps each old value                                                                                                                                                                                                                                                                                                        | 200 `Milestone` · 400 · 403 · 404 · 409 `milestone_not_open` · 422 `milestone_target_not_applicable`                                                                     |
| `POST /v1/milestones/:id/achieve`                                           | `prudent_admin`, `prudent_analyst`          | Confirm an activity, citing a published `reportId` on the same transaction, optional `note`. Procurement and repayment milestones are met by the data, never by hand                                                                                                                                                                                                                                                            | 200 `Milestone` · 400 · 403 · 404 · 409 `milestone_not_open`, `milestone_met_by_data`                                                                                    |
| `POST /v1/milestones/:id/cancel`                                            | `prudent_admin`, `prudent_analyst`          | Cancel an open milestone with a required `reason`; never deleted                                                                                                                                                                                                                                                                                                                                                                | 200 `Milestone` · 400 · 403 · 404 · 409 `milestone_not_open`                                                                                                             |
| `GET /v1/market/series`                                                     | all five roles                              | Every price series: source, URL, licence note, currency, unit, cadence, origin (`market`/`simulated`), latest value with its period, retrieval time and freshness, and the last fetch status (ADR-028)                                                                                                                                                                                                                          | 200 `MarketSeries[]`                                                                                                                                                     |
| `GET /v1/market/series/:code/observations?from=&to=`                        | all five roles                              | The latest revision of each period, oldest first                                                                                                                                                                                                                                                                                                                                                                                | 200 `SeriesObservation[]` · 400 · 404                                                                                                                                    |
| `GET /v1/transactions/:id/market`                                           | all five roles                              | The transaction priced at the market: price per unit with source, origin (`market`, `derived`, `simulated`), freshness, FX conversion or benchmark derivation; margins; mark-to-market of the verified volume, cover and headroom against outstanding principal; −10/−20/−30% sensitivity; history. No price → `price: null` with a reason, never zero                                                                          | 200 `TransactionMarket` · 404                                                                                                                                            |
| `GET /v1/market/exposure`                                                   | all five roles                              | Mark-to-market and sensitivity by commodity and in total, over the ACTIVE transactions the caller can see (a closed one is sold, ADR-033); lists those not valued and why                                                                                                                                                                                                                                                       | 200 `MarketExposure`                                                                                                                                                     |
| `GET /v1/audit?type=&cursor=`                                               | `prudent_admin`                             | The tenant's audit trail, oldest first, by `seq` cursor (ADR-032)                                                                                                                                                                                                                                                                                                                                                               | 200 `AuditEntry[]` · 403                                                                                                                                                 |
| `GET /v1/audit/verify`                                                      | `prudent_admin`                             | Re-walk the tenant's hash chain: `{intact, length}` or the first broken link (ADR-010)                                                                                                                                                                                                                                                                                                                                          | 200 `AuditVerification` · 403                                                                                                                                            |
| `GET /docs`, `GET /docs/openapi.json`                                       | public, only when `OPENAPI_ENABLED=true`    | Swagger UI and the OpenAPI document                                                                                                                                                                                                                                                                                                                                                                                             | 200                                                                                                                                                                      |

"Prudent staff" means `prudent_admin`, `prudent_analyst` and `prudent_verifier`. Verifiers review, return and publish reports, and acknowledge and resolve alerts; they do not draft reports or record recommendations.

## Money and dates

- Money is **an integer in the currency's smallest unit (kobo), sent as a string of digits** (`"8000000000"` is ₦80,000,000.00). Field names carry no unit suffix (ADR-024). JSON numbers lose precision above 2^53, so they are never used for money.
- `currency` is `NGN` only in this release.
- `expectedVolume` is a decimal string with up to three places (tonnes). Dates are `YYYY-MM-DD`; instants are ISO 8601 UTC.
- Outstanding principal is **always computed** as capital deployed minus the sum of repayments. It is never stored.

## Shapes

`Transaction`

```json
{
  "id": "4c41c7f0-…",
  "reference": "TX-ALPHA-SESAME",
  "status": "active",
  "investee": { "id": "…", "name": "Alpha Commodities" },
  "investor": { "id": "…", "name": "Investor A" },
  "commodity": "Sesame",
  "unit": "tonne",
  "currency": "NGN",
  "capitalDeployed": "10000000000",
  "principalRepaid": "2000000000",
  "outstandingPrincipal": "8000000000",
  "expectedVolume": "100.000",
  "procurementPrice": "100000000",
  "projectedSalePrice": "125000000",
  "startDate": "2026-10-01",
  "maturityDate": "2027-03-31",
  "deviationThresholdBps": 1000,
  "verified": {
    "verifiedVolume": "80.000",
    "expectedVolume": "100.000",
    "shortfallBps": 2000,
    "report": { "id": "…", "reference": "PMR-2026-0001", "revision": 1 },
    "publishedAt": "2026-12-18T15:02:11.000Z"
  },
  "closed": null
}
```

`verified` comes from the latest **published** report with a verified volume and is `null` until
there is one; drafts never move it (A3). `closed` is `null` while the transaction is active, and
once closed is `{ "at": "…", "by": { "id": "…", "name": "Prudent Admin" }, "reason": "Repaid in full" }`
(ADR-033). An `AccessGrant` carries `endKind`: `null` while active, `transaction_closed` when the
closure ended it (its investor keeps read-only sight), or `access_ended` when it ended any other way
(sight ends).

`RiskAlert` (ADR-027, ADR-032). `rule` is one of `procurement_shortfall`, `adverse_price`,
`milestone_overdue` and `manual`. For a shortfall, `latest` and `observations` hold each published
report's reading: `deviationBps` is the shortfall in basis points, and an observation's `severity`
is `null` when that report was within the threshold. For the other rules they are `null` and `[]`.
`market` holds an adverse-price alert's latest reading, `milestone` an overdue milestone with
`daysOverdue` counted when read, and `raisedBy` and `detail` belong to a manual alert.
`thresholdBps` is `null` for a milestone or manual alert. `cleared.report` is `null` when a
scheduled rule cleared the alert.

```json
{
  "id": "…",
  "transactionId": "…",
  "transactionReference": "TX-ALPHA-SESAME",
  "rule": "procurement_shortfall",
  "title": "Procurement below expectation",
  "detail": null,
  "status": "acknowledged",
  "severity": "medium",
  "thresholdBps": 1000,
  "unit": "tonne",
  "latest": {
    "report": { "id": "…", "reference": "PMR-2026-0002", "revision": 1 },
    "expectedVolume": "100.000",
    "verifiedVolume": "85.000",
    "deviationBps": 1500,
    "thresholdBps": 1000,
    "severity": "medium",
    "observedAt": "2026-12-20T10:00:00.000Z"
  },
  "observations": ["… the 80 t reading (2000, high), then the 85 t reading above"],
  "market": null,
  "milestone": null,
  "raisedBy": null,
  "raisedAt": "2026-12-18T15:02:11.000Z",
  "acknowledged": { "by": { "id": "…", "name": "Prudent Verifier" }, "at": "…", "note": "Called Alpha." },
  "cleared": null,
  "resolved": null,
  "updatedAt": "…"
}
```

An adverse-price alert's reading (the same figures as `GET /v1/transactions/:id/market`):

```json
"market": {
  "perUnit": "52880115",
  "projectedSalePrice": "66100144",
  "procurementPrice": "50000000",
  "priceVsProjectedBps": -2000,
  "priceVsProcurementBps": 576,
  "origin": "market",
  "seriesCode": "imf-soybeans",
  "period": "2026-11-01"
}
```

`Recommendation` (ADR-027). `overdue` is computed when read: open and past `dueDate` (Lagos time).

```json
{
  "id": "…",
  "transactionId": "…",
  "alertId": "…",
  "title": "Close the procurement gap",
  "action": "Procure the remaining 20 t and share the warehouse receipts.",
  "priority": "high",
  "responsibleParty": "investee",
  "dueDate": "2027-01-15",
  "status": "open",
  "overdue": false,
  "createdBy": { "id": "…", "name": "Prudent Analyst" },
  "createdAt": "…",
  "investeeResponse": { "by": { "id": "…", "name": "Alpha Commodities User" }, "at": "…", "text": "Agreed." },
  "closed": null
}
```

`POST /v1/transactions` request. The body is **strict**: an unknown field such as `organizationId` is a 400.

```json
{
  "reference": "TX-ALPHA-SESAME-2",
  "investeeOrganizationId": "…",
  "investorOrganizationId": "…",
  "commodity": "Sesame",
  "unit": "tonne",
  "currency": "NGN",
  "capitalDeployed": "4000000000",
  "expectedVolume": "40.000",
  "procurementPrice": "100000000",
  "projectedSalePrice": "125000000",
  "startDate": "2026-12-01",
  "maturityDate": "2027-05-31",
  "deviationThresholdBps": 1000,
  "agreementReference": "IB-ALPHA-2026-002"
}
```

`POST /v1/transactions/:id/repayments` request and response:

```json
{ "amount": "500000000", "receivedOn": "2026-12-20", "reference": "RCPT-ALPHA-002" }
```

```json
{
  "status": true,
  "message": "Repayment recorded",
  "data": {
    "id": "…",
    "transactionId": "…",
    "amount": "500000000",
    "currency": "NGN",
    "receivedOn": "2026-12-20",
    "reference": "RCPT-ALPHA-002",
    "createdAt": "2026-12-24T10:00:00.000Z",
    "transaction": {
      "id": "…",
      "reference": "TX-ALPHA-SESAME",
      "outstandingPrincipal": "7500000000",
      "currency": "NGN"
    }
  }
}
```

Money inputs must be **strings of digits** (a JSON number is a 400 `invalid_amount` on that field), positive and fit a PostgreSQL `bigint` (at most 9223372036854775807 kobo); `"0"` or a larger value is a 400. Two concurrent creates with one transaction `reference` give one 201 and one 409.

Re-sending the same `reference` with the same amount and date returns the original with status 200 and the header `Idempotent-Replayed: true`; a different amount or date is a 409. Two concurrent repayments that together exceed the outstanding principal cannot both succeed: the transaction row is locked, and a database trigger refuses over-repayment from any writer.

`AccessGrant`: `{id, transactionId, investor {id, name}, agreementReference, status: active|ended, effectiveFrom, effectiveTo, endedAt, endReason}`. There is no route that ends a grant yet. In the database, only active Prudent staff of the workspace can end one (by status, never by shortening its window), and only once outstanding principal is zero. A grant takes effect when the transaction is created, not at its start date.

`Me`: `{user {id, displayName}, organization {id, type, name, status, createdAt}, role}`.

`Session`: `{token, expiresAt, user {email, displayName}}`. Send it as `Authorization: Bearer <token>`.

`Invitation`: `{id, email, displayName, organization {id, name, type}, role, status, expiresAt, invitedBy {id, displayName}, acceptedAt, revokedAt, createdAt, updatedAt}`. It never contains the token.

`InvitationPreview`: `{email, displayName, organization {name, type}, role, expiresAt}`.

`PortfolioExposure`: `{organization {id, name}, totals, transactions [{id, reference, outstandingPrincipal}]}`.

`BookExposure`: `{totals, byInvestor [{id, name, totals}]}`, where `totals` = `{currency, transactionCount, capitalDeployed, principalRepaid, outstandingPrincipal}`.

`TransactionMarket` (ADR-028): money in kobo strings, decimals as strings, rates in basis points.
`price` = `{perUnit, origin, basisNote, observation {period, periodEnd, retrievedAt, retrievedFrom: live|snapshot|generated, revision}, freshness {status: current|stale, ageDays, staleAfterDays}, source {seriesCode, name, url, description, licenceNote}, conversion {sourceValue, sourceCurrency, rate, rateMethod: period_average|latest_on_or_before, rateFrom, rateTo, rateDays, rateSeriesCode, rateSourceName, rateStale} | null, derivation {method: benchmark_index, benchmarkStart, benchmarkLatest, changeBps} | null}`, or `null` with `unavailable {reason: no_series|unit_mismatch|no_observations|no_fx_rate|no_start_benchmark, message}`. Then `procurementPrice`, `projectedSalePrice`, `marginPerUnit`, `projectedMarginPerUnit`, `priceVsProcurementBps`, `priceVsProjectedBps`, `verifiedVolume`, `markToMarket`, `outstandingPrincipal`, `coverRatioBps`, `headroomBps` (negative = already short of covering), `sensitivity [{fallBps, perUnit, markToMarket, coverRatioBps, loss}]`, `history [{period, perUnit}]`. Everything that needs a verified volume is `null` until a report is published.

`Milestone` = `{id, transaction {id, reference}, kind, title, description, dueDate, target {volume, unit, amount, currency}, status: upcoming|overdue|achieved|cancelled, daysToDue, progress {actual, progressBps, achievedOn, late, basis}, confirmed {by, at, report, note} | null, cancelled {by, at, reason} | null, createdBy, createdAt, updatedAt}`. `basis` is `{kind: report, report {id, reference, revision}, periodEnd, publishedAt}` (procurement, activity), `{kind: repayment, repaymentId, receivedOn}` (the repayment that first reached the target), or `null`. `actual` is the current verified volume or the total repaid; it is `null` for an activity and before any report is published.

## Workflows served (assessment §6)

| Step                                                                          | Built?                                | Route                                                                                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| §3A. Prudent creates and manages investee profiles                            | API yes, screen no                    | `POST`/`PATCH /v1/organizations`, `/verify`, `/suspend`, `/reactivate`, `/archive`; members: `PATCH /v1/organizations/:id/contact` |
| 1. Prudent creates a transaction for an investee                              | Yes                                   | `POST /v1/transactions`                                                                                                            |
| §3A. Prudent manages transaction records                                      | API yes, screen no                    | `POST`/`GET /v1/transactions/:id/amendments`                                                                                       |
| 2. The investor gets access through the agreement                             | Yes, in the same database transaction | access grant created with the transaction                                                                                          |
| 2. Prudent sets expected activities, obligations and milestones               | API yes, screen no                    | `POST /v1/transactions/:id/milestones`; progress on `GET /v1/transactions/:id/milestones`, `/v1/milestones`                        |
| 3–7. Monitoring visit, evidence, report, verification, publication            | API yes, screen no                    | `POST /v1/transactions/:id/reports`, `/v1/reports/:id/evidence`, `/submit`, `/publish`                                             |
| Section 5. Risk alert when verified procurement deviates beyond the threshold | API yes, screen no                    | raised by `POST /v1/reports/:id/publish`; `GET /v1/transactions/:id/alerts`                                                        |
| Recommendations to both parties                                               | API yes, screen no                    | `POST`/`GET /v1/transactions/:id/recommendations`, `/v1/recommendations/:id/response`                                              |
| 8. A repayment is recorded                                                    | Yes                                   | `POST /v1/transactions/:id/repayments`                                                                                             |
| 9. The investor dashboard shows the updated exposure                          | API yes, screen no                    | `GET /v1/portfolio/exposure`                                                                                                       |
| 10. Prudent's book reflects it                                                | API yes, screen no                    | `GET /v1/book/exposure`                                                                                                            |
| §3C. Access ends with the obligation; the investor keeps its history          | API yes, screen no                    | `POST /v1/transactions/:id/close`; the investor keeps read-only sight (ADR-033)                                                    |
| Section 4. Commodity prices against each transaction                          | API yes, screen no                    | `GET /v1/transactions/:id/market`, `/v1/market/series`, `/v1/market/exposure`                                                      |

## Sample data

`pnpm db:seed` (development and test only) loads the assessment's book into the dev tenant: Prudent Monitoring, Investor A, Investor B, Alpha Commodities, Horizon Trading and Meridian Minerals, one user each (Prudent has admin, analyst and verifier), and the three transactions. Outstanding: Alpha ₦80m, Horizon ₦50m, Meridian ₦50m; Investor A ₦130m, Investor B ₦50m; book ₦180m. Volumes, prices, dates and agreement references are **fictional assumptions**; the assessment gives only capital and repayments.

## Conventions (implemented)

**Response envelope (ADR-024)**

Every response except `/health/*`:

```json
{ "status": true, "message": "Transactions retrieved", "data": [ … ], "meta": { "perPage": 50, "nextCursor": "…" } }
{ "status": false, "message": "Some fields need attention.", "code": "validation_failed",
  "fields": [ { "field": "amount", "code": "invalid_amount", "message": "…" } ], "requestId": "…" }
```

- Branch on **`code`**, never on `message`. `retryable: true` marks the errors worth repeating.
- Field codes: `required`, `invalid_type`, `invalid_format`, `invalid_value`, `invalid_amount`, `too_short`, `too_long`, `too_small`, `too_big`, `not_allowed` (an unknown field or query parameter, one entry per key).
- Lists take `?perPage=` (1–100, default 50) and `?cursor=`; `meta.nextCursor: null` is the last page.

**Correlation**

- Send `x-request-id`. It is honoured if it matches `[A-Za-z0-9._:-]{1,128}`; otherwise a UUID is minted.
- It is returned on every response, logged on every line, and is the `requestId` of every error.

**Error codes**

| Code                                | Status | Meaning                                                                         |
| ----------------------------------- | ------ | ------------------------------------------------------------------------------- |
| `validation_failed`                 | 400    | The request failed validation; see `fields`                                     |
| `unauthenticated`                   | 401    | No session, or it is forged, expired or ended                                   |
| `invalid_credentials`               | 401    | Wrong email or password (one answer for both)                                   |
| `forbidden`                         | 403    | Signed in, but the role may not do this                                         |
| `maker_checker_required`            | 403    | The caller contributed to the report, so someone else must publish it           |
| `membership_required`               | 403    | The login has no membership in this workspace                                   |
| `membership_inactive`               | 403    | The membership, user or organization is not active now                          |
| `not_found`                         | 404    | No such resource or route, or one the caller may not see                        |
| `reference_taken`                   | 409    | The reference is already used (transaction or repayment)                        |
| `idempotency_key_reused`            | 409    | The reference was used with different details                                   |
| `idempotency_in_progress`           | 409    | The same request is still running (retryable)                                   |
| `already_member`                    | 409    | The email already belongs to someone in this workspace                          |
| `invitation_pending`                | 409    | The email already has a pending invitation                                      |
| `invitation_not_pending`            | 409    | Resend or revoke on an accepted or revoked invitation                           |
| `report_not_editable`               | 409    | The report is not a draft, so it cannot be changed, given evidence or submitted |
| `report_not_submitted`              | 409    | Only a submitted report can be returned or published                            |
| `report_not_amendable`              | 409    | Only a published report can be amended                                          |
| `report_already_amended`            | 409    | The report already has an amendment; continue that one                          |
| `transaction_closed`                | 409    | The transaction is closed: nothing new is recorded under it (ADR-033)           |
| `transaction_principal_outstanding` | 409    | Principal is still outstanding, so the transaction cannot close (see `meta`)    |
| `transaction_open_work`             | 409    | A milestone, report or recommendation is still open (counts in `meta`)          |
| `invitation_unavailable`            | 410    | The invitation link is used, revoked, expired or unknown                        |
| `reset_link_unavailable`            | 410    | The reset link is used, expired or unknown                                      |
| `payload_too_large`                 | 413    | The upload is larger than 10 MB                                                 |
| `unsupported_media_type`            | 415    | The file is not a PDF, JPEG, PNG or WebP (judged by its bytes)                  |
| `invalid_party`                     | 422    | An organization id is not an active organization of the right type              |
| `role_mismatch_type`                | 422    | The role does not fit the organization's type                                   |
| `repayment_exceeds_outstanding`     | 422    | The repayment is larger than the outstanding principal (see `meta`)             |
| `too_many_requests`                 | 429    | Rate limited; `Retry-After` header and `meta.retryAfterSeconds`                 |
| `internal_error`                    | 500    | Unexpected failure; the detail is never sent to the client                      |

**Authentication (ADR-013)**

- `Authorization: Bearer <token>` from `POST /v1/auth/sign-in` or an accepted invitation. The token is an opaque, signed session id; the session lives in Postgres and is checked on every request.
- A session ends after 30 idle minutes, 8 hours in total, sign-out, or a password reset.
- There is no sign-up. People join by invitation from a Prudent administrator.
- The tenant comes **only** from the session's login.

**Authorization**

- Routes are default-deny. A protected route must declare its roles.
- Roles come from the caller's membership in the database, read on every request. Which records an investor or investee may see is decided by their organization's link to each transaction: an explicit predicate in every query, with record-level RLS underneath (ADR-023).

**Idempotency**

- The persistence layer is implemented: tenant + key scope, request hash, replay, conflict and lease.
- The `Idempotency-Key` HTTP header is not handled yet. The two writes that exist are idempotent by their business `reference` (ADR-009).

**Versioning:** URL major version (`/v1`).

## Contract types

Defined in `@ark-prudent/contracts` and shared by the API, worker, portals and tests:

| Type                                                         | What it is                                                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `HealthStatus`                                               | Health response body                                                                                                                       |
| `ApiError`, `successSchema`, `listSchema`, `ERROR_CATALOGUE` | The envelope and every error code with its status and default message                                                                      |
| `EventEnvelope`                                              | Async event envelope: `id`, dotted `type`, `schemaVersion`, `tenantId`, `occurredAt`, `correlationId`, `causationId?`, `actor?`, `payload` |
| `canonicalJson`, `digestOf`                                  | JCS-style canonical serialisation and `sha256:` digests, with a golden-vector test                                                         |

The OpenAPI document is generated from code (`@nestjs/swagger`). Whether to move to contract-first before partner-facing endpoints is decision **ADR-014**.
