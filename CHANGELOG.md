# Changelog

All notable changes to ARK Prudent. Each release is written **before** it is tagged
([ADR-022](docs/adrs/ADR-022-session-based-delivery-workflow.md)). Versions follow SemVer; nothing
is released yet.

## [Unreleased]

### S1/session-52: an API reference generated from the code, published on GitHub Pages

- **Added: an OpenAPI 3.1 reference** at https://lintdeveloper.github.io/ark-prudent/ (Swagger UI),
  committed as `docs/api/openapi.json`. `tools/openapi` builds it without starting the API: routes,
  roles and request schemas from the controllers, every shape from the Zod contracts, and purposes,
  response types and error codes from `docs/api/api-overview.md`. All 80 routes, 63 schemas.
- **Added: a check that the three agree.** Generation fails on an undocumented route, a documented
  route no controller declares, an unknown contract type or error code; `pnpm openapi:check` also
  fails when the committed file is stale. Both run in CI.
- The page is static: Swagger UI comes from the locked `swagger-ui-dist`, so nothing loads from a
  third party, and "Try it out" is off because the demo API does not accept browser calls from
  other sites. The API's own `/docs` stays off in production. ADR-043; ADR-014 amended.

### S1/session-51: a refused form keeps what was typed; a real not-found page

- **Fixed: a refused form came back empty.** Every form action answers a refusal by redirecting back
  with an error code, and the page rendered the form afresh, so one mistaken date on "Open a
  transaction" cleared thirteen fields. The portals now keep a form's fields in the tab's
  `sessionStorage` as it is submitted and put them back when the page returns with `?error=`
  (`portal-kit/src/client/form-memory.ts`). Hidden fields, files, passwords and anything named like a
  token are never kept; an entry is dropped once used, on any return without an error, and after ten
  minutes. A convenience only: every rule is still the server's.
- **An end date cannot be picked before its start.** Maturity follows Start on the transaction form,
  and a report's period end follows its period start (`data-min-from`). The API and the database
  still refuse the pair (`transactions_dates_ordered`).
- **Fixed: dropdown arrows sat against the right border.** The browser draws a select's own arrow at
  the edge whatever the padding; selects now hide it (`appearance-none`) and draw a chevron inset like
  the text of every other control.
- **Fixed: a missing or unshared page showed Next's bare "404 · This page could not be found".** All
  three portals render their own page inside the signed-in shell, worded the same for a record that
  does not exist and one that is not the reader's (ADR-023), including for addresses no page answers.
  Still HTTP 404; the acceptance e2e now checks the wording.

### S1/session-50: the API's base URL answers instead of a 404

- **Fixed: opening https://api.arkprudent.duckdns.org/ returned `404 {"status":false,...}`**, which reads
  as an outage. `GET /` now answers 200 in the API's own envelope: `{ "status": true, "message":
"Prudent Monitoring API is running.", "data": { service, version, time } }`. Like `/health/live` it
  touches no dependency, so an anonymous visitor cannot make it query the database. The orchestrator
  probes `/health/live` and `/health/ready` are unchanged. A unit test and an e2e test check it.

### S1/session-49: the README links the Linear delivery summary

- **The plan behind the build is public.** Below its documentation table, the README links a read-only Linear
  page listing the eight projects and the issue for each session, with what was done and what was
  deliberately deferred.

### S1/session-47: unresolved alerts counted and named one way; labelled sample evidence

- **Fixed: the transaction list said "1 open alert" where the alerts page showed Open 0.** The list
  counts open **and** acknowledged alerts, which the alerts page files under two statuses. Every
  summary now says "unresolved" (open or acknowledged; never cleared or resolved), the alerts page
  gains an **Unresolved** filter built from the same predicate, and `openAlerts` is renamed
  `unresolvedAlerts`. The lifecycle is unchanged.
- **Sample evidence says what it is.** Each generated site-visit PDF now opens with "Illustrative demo
  evidence - not real-world verification" and says it is sample data standing in for the visit.

### S1/session-46: assessment readiness — the demo's story, A5/A8/A9 in the portals, and the docs

- **Fixed: the sample history published 82 t for Alpha, an 18 % shortfall.** The assessment says
  80 t verified against 100 t, a 20 % shortfall (§5, A2). `pnpm db:story` now writes 80 t (the e2e
  already used 80 t). At 20 % the alert is graded high, not medium. `db:story` never rewrites a published
  report, so the live demo was corrected on 2026-12-27 through the admin portal's correction workflow:
  PMR-2026-0002 revision 2 (80 t, 20 %, alert graded high) drafted by the analyst and published by
  the verifier; revision 1 (82 t) is kept as superseded history.
- **Fixed: the evidence the sample history attaches was not a readable PDF** (no page tree). It is
  now a one-page A4 PDF with a correct cross-reference table; a test checks every offset.
- **Fixed (A8): investors and investees saw only who published a report.** The assessment asks for
  who created, verified and amended it, and when. Every party now sees who drafted it and when, who
  verified and published it and when, that a correction corrects its revision, and when a later
  correction replaced it. Prudent also sees when it was submitted.
- **Fixed (§4, A9): the transaction page's market card did not say a price was simulated.** It is
  the only price an investee sees. It now labels a simulated or benchmark-derived price, gives the
  date it was retrieved, prices in the transaction's own unit, and, with no price, gives the
  API's reason instead of "No price series for this commodity."
- **Proof added:** the portal e2e now asserts that the investee's portal names the investor with
  access (A5), that the investor reads who drafted and who published a report (A8), and that the
  sesame price is labelled simulated in both portals (A9).
- **Docs reconciled with what is built and deployed:** README (status, a Live demo section, the
  repository tree), AGENTS.md, the system and API overviews, the architecture-decisions overview,
  the security gaps, application boundaries, dependency map, local setup, and 23 ADR status lines
  that said "not deployed" (each with its register row). Production is still not deployed, and each
  says so.

### S1/session-43: OpenTelemetry traces and metrics (ARK-41)

- **Added: traces and metrics for the API and the worker** (`packages/telemetry`, ADR-017 now
  Accepted). They are **off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set**, and then exported over
  OTLP/HTTP; with it unset no SDK is loaded. No telemetry backend is approved, so no deployment sets
  it. Staging and production refuse an endpoint that is not https or that has credentials in it
  (the key goes in `OTEL_EXPORTER_OTLP_HEADERS`).
  - Traced: inbound HTTP with the route template, outbound HTTP and `fetch`, PostgreSQL queries,
    and by hand the worker's relay (batch, event, consumer), the audit sealer, the rate-limit
    sweep, the market cycle and the API's per-tenant alert sweep.
  - Metrics: request duration and the pg client metrics; `ark.outbox.events` by type and outcome,
    `ark.outbox.lag`, `ark.alerts.raised` by rule (after the commit) and `ark.audit.seals`.
  - Every log line written inside a span carries `trace_id` and `span_id`, next to `correlationId`.
- **Security: what leaves the process is an allowlist.** No URL, query string, client address,
  user agent, header, body or database user is exported, and no host a client named (server spans
  and metrics drop `server.address`/`server.port`). SQL is tokenised with PostgreSQL's rules:
  literals become `?`, comments are removed, and a statement that does not tokenise cleanly is not
  exported. Status and exception messages are dropped. An endpoint with a query string or fragment
  is refused. An e2e runs the built API and worker
  against a local OTLP receiver and finds no password, email, request-body text, query token,
  hostile Host value, collector key or tenant id in what it received. An inbound `traceparent` is
  ignored.
- **Changed: both backends' `main.ts` start telemetry and then import the application**
  (`server.ts`, `run.ts`), because the instrumentations patch modules as they load; an ESM loader
  hook is registered for Express, which NestJS 12 imports as ESM. The image's `CMD`, the healthchecks
  and the exit code on SIGTERM are unchanged. Shutdown drains within the application's existing
  budget, then flushes telemetry within 3 s of its own; the force-exit deadline is the sum.
- **Fixed: the single-host stack stopped the API and worker after Docker's default 10 s**, short of
  their own drain (25 s). Both now have `stop_grace_period: 35s`.
- **Changed: a startup failure prints its stack** unless it is a configuration error, which still
  prints only the keys at fault.

### S1/session-42: risk alerts by email (ARK-37)

- **Added: risk alerts by email (ADR-041).** When an alert is raised, by a published report, the
  scheduled price and milestone rules or a Prudent operator, the worker emails each person who turned
  alert emails on and whose organization can read that alert. Who can read it is decided by reading
  the alert as that organization, with the same query `GET /v1/alerts/:id` uses, under RLS: an
  investor that does not finance the transaction is never emailed, whatever it chose.
  - **Off by default, per person.** Nobody is emailed until they turn it on themselves, from a new
    **Notifications** page in the account menu of all three portals, or `PATCH /v1/me/notifications`
    `{alertEmails}` (`GET` reads it). The demo's seeded addresses do not exist, so a default of on
    would have bounced on every alert.
  - **One email per person per alert.** One outbox event per recipient, queued in the transaction
    that raised the alert; the inbox makes a redelivered event send nothing.
  - **The email says little:** the rule, severity and transaction reference, a link to the alert on
    the recipient's own portal and a link to turn the emails off. No amounts, volumes or details.
- **Added: migration `20270110090000_alert_email_preferences`.** `notification_preferences`, with a
  policy that lets a person read and write only their own row (`app.user_id`, new
  `prudent_current_user()`), and `prudent_alert_email_subscribers()`, a SECURITY DEFINER function
  executable by the API role only, listed in the security catalog.
- **Not built:** webhooks; emails for observations, clearing, re-opening or resolution; digests and
  per-rule choices; a re-check of the preference at send time; bounce handling. ADR-027 is amended.

### S1/session-41: a Content-Security-Policy for the portals

- **Every portal page is served with a nonce-based policy.** The proxy makes a fresh 128-bit nonce per
  request; Next.js stamps it on its own scripts, and the browser runs only scripts carrying it
  (`'strict-dynamic'`; no `unsafe-inline`, and no `unsafe-eval` outside `next dev`). An injected
  `<script>` or inline handler does not execute even where output encoding failed. Nothing is loaded,
  fetched or framed from another origin; `object-src`, `base-uri` and `frame-ancestors` are `'none'`.
- Every page now renders per request (`connection()` in each root layout): a page prerendered at
  build time would carry no nonce, and its scripts would be blocked.
- Styles allow `'unsafe-inline'`, because a nonce cannot cover a `style` attribute and an injected
  style cannot run code.
- **Evidence downloads keep their stricter `sandbox; default-src 'none'`.** The first version
  overwrote it, and the existing e2e caught that.

### S1/session-39: container image scanning

- **CI scans every image.** A new `image-scan` job in the supply-chain workflow builds each of the five
  images and scans it with Trivy (digest-pinned), failing on a HIGH or CRITICAL advisory that has a fix.
  It runs on every pull request and in the weekly scheduled run.
- **The images were clean of our own code but not of what they were built on.** The first scan found 56
  fixable HIGH or CRITICAL advisories per image: 27 in the base image's Debian packages (perl-base, glibc,
  zlib, util-linux, PAM and others), cleared by moving the base image pin to the current
  `node:24-bookworm-slim` (Node 24.24.0); and 29 in the npm, corepack and yarn bundled with Node (tar,
  undici, brace-expansion and others), which the runtime never runs and now deletes. Every image scans at
  zero.
- **A pull request's SBOM records the pushed commit**, not the temporary merge commit GitHub builds,
  which no branch contains.

### S1/session-40: the demo deployment (ARK-30)

- **Added: a single-host deployment** (`infrastructure/deployment/single-host`). It runs the API,
  worker, three portals and PostgreSQL 17 as one Compose stack behind an existing Traefik, which
  issues the certificates. It keeps the deployed rules of ADR-036 and ADR-037:
  - PostgreSQL accepts TLS only and is verified by name (`sslmode=verify-full`, its own CA);
  - migrations run as a non-superuser owner;
  - secrets are generated on the host;
  - HSTS is set at the edge.

  PostgreSQL sits on a network with no internet route. The API and portals share the proxy's
  network, which does have one; the runbook says so. Secrets live outside the source tree and are
  excluded from every Docker build context. ADR-019 is amended; production hosting stays open.

- **Added: `Dockerfile.tools`**, the image for a deployment's one-off jobs: migrations, the demo
  seed, demo credentials and the demo history. pnpm is fetched at build time, because the jobs run
  with no internet route.
- **Added: the demo history on a deployed demo tenant.** `pnpm db:story -- --deployed-demo
--credentials <file>` signs each demo account in with its own password from `demo:credentials`
  (ARK-32), instead of refusing every deployed database. Without `--deployed-demo` a deployed
  database is still refused, and the shared `SEED_PASSWORD` is never used there.

### S1/session-44: audit export verifiable offline

- **Added: `POST /v1/audit/export` (ADR-042).**
  - A Prudent administrator downloads the tenant's whole audit trail and every seal as one JSON
    Lines file, `audit-export-<tenant>-<date>.jsonl`.
  - The file has a header, then one line per record and per seal, then an `end` line with the
    counts and the chain head.
  - The export is recorded in the trail as `audit.exported`, naming who took it, and that record is
    the file's last.
  - Every other role is refused.
- **Added: `pnpm audit:verify-export <file> --public-key <key>`.**
  - It checks an export offline: no database, no network, no configuration. It uses the same chain
    and seal functions as `GET /v1/audit/verify`, so the two checks cannot drift.
  - Exit 0 means verified ("intact through seq N, sealed through seq M at T").
  - Exit 1 means broken, naming the first broken seq and line.
  - Exit 2 means it could not be checked: the file was cut short or is not an export, or no key
    was passed.
  - Only keys the auditor passes are trusted. The keys listed in the file are reported, never used.
- **Fixed in review, before merge.**
  - A `__proto__` key added to a sealed record's payload still verified: the verifier hashed the
    schema's copy of the payload, which drops that key. It now hashes the payload as parsed, as
    the online check does.
  - A file with its seals removed (and its `end` line adjusted) still said VERIFIED. It is now
    exit 2 "not fully verified" unless every record but the export's own is sealed, or at most
    `--max-unsealed N` follow the last seal; the verifier says to compare the last seal with a copy
    Prudent gave you earlier.
  - The header's `exportedAt` is now checked against the export's own record, and every time in
    the file must be written exactly as `toISOString()` writes it.
  - The export no longer holds the tenant's chain-head lock while it reads: its own record commits
    first, then the closed range is read a page at a time, each in its own short transaction.
- **Added: Download export on the admin portal's audit page**, with a note on how to verify it.
  It is a form post, checked as coming from the portal.
- **Docs.** ADR-042 is new and amends ADR-039. The register, the API overview and the security
  foundation are updated; the foundation's "audit trail export" gap is closed.
- **A boundary rule.** A dependency-cruiser rule keeps the verifier and the modules it runs on off
  the database client, Prisma and pg.

### S1/session-37: dependency advisories and an SBOM per build (ARK-42)

- **Fixed: two high-severity advisories in production dependencies.** Both came in through the
  Prisma CLI:
  - `effect` GHSA-7589-6fvf-x4pw, a ReDoS;
  - `mysql2` GHSA-f763-mv98-7rv9, an SQL injection.

  Each is now held at or above its fix by a scoped override in `pnpm-workspace.yaml`.

- **Added: `pnpm deps:audit` (ADR-040).**
  - It fails on any high or critical advisory, in production or development dependencies.
  - An exception goes in `security/audit-allowlist.json`, by GHSA id, with a reason and an expiry.
  - A scan that could not run fails rather than passing.
- **Added: `pnpm sbom:build`.** It writes a CycloneDX 1.7 SBOM per app, and checks each one against
  the app's declared dependencies.
- **Added: a Supply chain CI workflow.** It runs both on every PR, on pushes to `main` and
  `develop`, and weekly, and keeps the SBOMs as a 90-day artifact.
- **Docs: the security foundation's gap list was behind the code.** It now records body limits
  (ADR-038), audit sealing (ADR-039) and this session as built. Container scanning stays open.

### S1/session-36: the audit trail is sealed (ARK-40)

- **Added: signed seals over the audit chain (ADR-039).**
  - Every five minutes the worker signs each tenant's chain head with an Ed25519 key that the
    database never holds, and stores the result in the new append-only `audit_seals` table.
  - The worker reaches that table only through two SECURITY DEFINER functions. The second refuses a
    seal that does not match the stored record.
- **Changed: `GET /v1/audit/verify` checks the seals as well as the chain.**
  - Before, the table owner could edit a record and recompute every later hash, and the chain would
    still verify. That rewrite is now reported as broken at the first seal it invalidates.
  - An intact answer also says how far the trail is sealed (`sealing`), and the audit screen shows
    this.
- **Added: `pnpm --filter @ark-prudent/database audit:keygen <file>`.** It writes the private key to
  a new 0600 file and prints the public key.
- **Changed: staging and production refuse to start without sealing.**
  - The worker needs `AUDIT_SEAL_PRIVATE_KEY`; the API needs `AUDIT_SEAL_PUBLIC_KEYS`.
  - Neither accepts the published development key. Development and test default to that key, so
    local seals can always be checked.

### S1/session-35: request body limits per route (ARK-39)

- **Fixed: a full monitoring report can be saved.** One global 100 KB limit refused the largest
  report its contract allows.
- **Changed: limits are now set per route.**
  - Report create and update take up to 1 MiB; every other write takes 32 KiB. Both figures
    allow for every character being sent as a `\uXXXX` escape.
  - A protected route refuses a signed-out caller before reading its body.
  - An oversized body is a 413 that states the route's limit (`meta.limitBytes`).
  - A non-JSON body on a JSON route is a 415.
- **Added: `maxJsonBodyBytes(schema)` in the contracts.** It computes the largest body a request
  schema accepts. A test checks every request schema against its route's limit, so a widened
  field that outgrows its route fails by name.
- **Fixed: four request fields had no input bound:**
  - `expectedUpdatedAt` (an invalid value is now a 400, not a 409);
  - `registrationNumber`;
  - the sign-in and reset email;
  - the money pattern in OpenAPI.

### S1/session-34: `Idempotency-Key` on the money writes (ARK-36)

- **Added: an optional `Idempotency-Key` header** on the five money writes: opening, amending and
  closing a transaction, and recording and reversing a repayment.
  - A retry with the same key and request replays the first response (`Idempotent-Replayed: true`)
    with no second effect.
  - The same key with a different request is `409 idempotency_key_reused`.
  - A request that fails does not use up its key.
  - The key is claimed in the request's own transaction, so it commits or rolls back with the effect.
- **Added: `{ idempotencyKey }`** on the TypeScript client's five money methods.
- **Changed:** the `idempotency_key_reused` message now covers both the reference and the key.

### S1/session-33: list paging and the portals' acceptance (ARK-27, ARK-28, ARK-29)

- **Added: on-screen paging on every list.** Transactions, reports, alerts, recommendations,
  milestones and activity show 25 at a time with Previous and Next (`?page=`), over the complete
  list the API returns, so the filter counts stay true. A filter starts again at page 1; a page past
  the end shows the last one. Activity is no longer cut off: the Activity page kept the latest
  100 events and a transaction's Activity tab the latest 50; both now page over all of them. An
  action on a filtered alerts list returns to the same filter and page.
- **Added: an end-to-end proof of the portals' acceptance criteria.** Empty states and paging;
  Investor A's exact two transactions and totals, and Investor B's transaction refused as not
  found; the market price's freshness label; an investee seeing nothing beyond its own financing,
  updating its contact details through the page, and refused every other organisation change.

### S1/session-32: demo credentials (ARK-32)

- **Added: `pnpm demo:credentials`.** Each sample account in a deployed tenant gets its own
  27-character password instead of the development seed's shared one, and its sessions end. The
  change is one transaction, scoped as the tenant's Prudent organisation as the API is. The
  passwords are written once, inside that transaction, to a git-ignored 0600 file, and never
  printed. It refuses a tenant without the sample accounts, and refuses to replace an existing
  file without `--force`. If the file cannot be put in place after the commit, the temporary copy
  is kept and named. It updates a credential by login, so one the reset flow created is
  updated rather than refused.
- **Changed: `pnpm db:seed` on a deployed database.** Development and test seed as before. Any
  other `APP_ENV` needs `--deployed-demo` and refuses `SEED_PASSWORD`, so a demo tenant's accounts
  can sign in only with the per-account passwords from `demo:credentials`.
- **Added: `pnpm demo:check`.** It signs every account in through the portals' own forms against
  any URLs, local or deployed. Each must reach its dashboard on its own portal and be refused on
  the other two; Investor A and Investor B must see transactions, none in common.

### S1/session-31: market exposure and the audit trail in the portals (ADR-010, ADR-028)

- **Added: `/market` in the admin and investor portals.** Exposure at today's prices over the
  active transactions the viewer can see, as `GET /v1/market/exposure` decides: the whole book for
  Prudent, its own transactions for an investor. Market value, outstanding, cover and the loss if
  prices fall, in total and per commodity; each transaction that cannot be valued, with the API's
  reason; every price series with its source, cadence, origin (simulated ones labelled),
  freshness and fetch failures. `/market/:code` lists one series' observations with source and
  licence.
- **Added: `/audit`, for administrators.** The tenant's hash-chained entries by sequence number, a
  page at a time, filterable by type, each with every recorded field and its hash. The chain is
  verified on the first unfiltered page or on request, not on every page, because verification
  re-hashes the whole trail. An analyst sees a page explaining the restriction.
- **Fixed before merge:** the first cut verified the chain on every view (found in self-review).
- ADR-018's "Not built" list is now empty: every action the API supports has a screen.

### S1/session-30: organisations, people and invitations in the admin portal (ADR-031, ADR-032)

- **Added: organisations.** Record an investor or investee, edit its profile with a reason (only
  changed fields are sent; an emptied field is cleared), and record the register check with its
  reference. A look-alike name is held back until it is ticked as a different company.
- **Added: organisation status.** An administrator suspends, reactivates or archives an
  organisation, with a reason. Prudent's own organisation always stays active.
- **Added: people.** An administrator invites people to any organisation in a role its type can
  hold, changes a Prudent member's role, and suspends, reactivates or ends a membership, never
  their own.
- **Added: `/team`.** Prudent's own people and every invitation by status, with resend (a new
  link) and revoke.
- **Fixed before merge:** the duplicate-name gate had never been tested, because the e2e form
  reader posted unticked boxes. The reader now behaves as a browser does.

### S1/session-29: transactions complete in the admin portal (ADR-031, ADR-033, ADR-034)

- **Added: open a transaction** (`/transactions/new`): investee, investor, the financing agreement
  that grants the investor access, and the terms. Money is entered in naira, the shortfall
  threshold in percent.
- **Added: change terms** (`/transactions/:id/amend`). A correction needs a reason; an amendment
  needs the agreement's reference and effective date; only changed terms are sent. The API's
  refusals become messages saying what blocks the change (a maturity before a repayment, report
  period or milestone; a capital below what has been repaid). Only an error code reaches the page.
- **Added, for administrators:** reverse a repayment once, with its own reference and a reason;
  close a transaction once nothing is outstanding, and otherwise see how much is still owed.
- **Added, in every portal:** a History tab with each correction and amendment (old and new
  values), who has access under which agreement and how that access ended; and a closed card.
- **Changed:** money inputs are grouped in thousands (₦100,000,000), so ₦100m is not misread as
  ₦10m.
- No API change.

### S1/session-28: milestones complete in the portals (ADR-030 amended)

- **Added, in the admin portal:** set a milestone (each kind with only its own target), revise it
  with a reason (only changed fields are sent), confirm an activity by citing a published report
  on its transaction, and cancel it with a reason.
- **Added, in every portal:** a milestone page with its progress, the report or repayment it rests
  on, whether it was met on time, and who confirmed or cancelled it. The investor portal gains a
  Milestones menu item.
- **Fixed in the API: a milestone met by its data could be cancelled.** Procurement and repayment
  milestones are never stored as achieved, so cancel saw a met one as open and turned a target the
  investee had met into "cancelled". Cancel now reads the computed status and refuses with
  `milestone_met`. Revise stays allowed with its audited reason, so a mistyped target can be
  corrected and a due date moved; the first cut refused revise too, which could lock a
  transaction's term, and was narrowed before merge.

### S1/session-27: alerts and recommendations complete in the portals (ADR-027)

- **Added, in the admin portal:** raise an alert at medium or high severity from what a visit
  showed; run the rules now (administrators only, as `alerts.evaluate` requires); an alert page
  showing what Prudent saw, who raised it, when it cleared and the recommendations answering it;
  record a recommendation from the alert; withdraw a recommendation with a reason.
- **Added, in every portal:** a Recommendations list filtered by open, overdue, done and
  withdrawn, with the due date, the investee's response and how each closed.
- **Added, in the investee portal:** an Alerts page for its own transactions, and a response to a
  recommendation, once; a replay is refused with `recommendation_already_answered`.
- **Fixed:** the Edit page of a draft report sent no `expectedUpdatedAt`, so two editors lost one
  save silently. It now sends the version it read, and a stale copy is refused `report_changed`.
- No API change.

### S1/session-26: reports complete in the portals (ADR-026)

- **Added: findings** on every report (severity, category, note, declared and counted quantities,
  condition). Staff add and remove them on a draft; a removal carries the finding as the page
  showed it, so a list that changed meanwhile is refused `stale_form` rather than the wrong
  finding being removed.
- **Added: evidence** upload on a draft, up to the API's 10 MB limit, and download through the
  portal as the signed-in person, so the API decides who may see the file. It is served as an
  attachment under `Content-Security-Policy: sandbox`.
- **Added: edit details** on a draft (period, visit dates, site, volume or "not measured",
  summary) and **issue a correction** on a published report: a new revision that needs a reason,
  carries the findings forward and links to the one it supersedes.
- **Added in the API: `expectedUpdatedAt` on `PATCH /v1/reports/:id`.** Optional, compared under
  the row lock the update already holds; a stale edit is refused `report_changed` (409).
- **Fixed before merge:** a finding written through the API could never be removed; concurrent
  finding edits lost one silently; uploads near 10 MB were cut off by Next's request proxy.

### S1/session-25: the sample book retired; the portals run on the API

- **Removed: the sample book** (`PORTAL_DATA=demo`): its data source, the password-free sample
  sign-in, the `PORTAL_DATA` switch and the banner. The pages, the e2e and the deployment run one
  path. ADR-018 §4 records why (owner's decision, 2026-12-26).
- **Added: `pnpm db:story`** (`tools/sample-history`). The seeded people's monitoring history,
  written through the API as them, never SQL, so every rule, read model and the audit hash chain
  hold: reports in every state, acknowledged, manual and overdue-milestone alerts,
  recommendations in every state, and milestones achieved and overdue. It reads before each step,
  so a second run writes nothing and an interrupted run finishes on the next.
- **Fixed: "today" is the date in Lagos, read per request.** The dashboards showed the sample
  book's fixed 26 December 2026 on any day.
- **Fixed before merge:** fixed-date milestones aged into overdue alerts; the rules were skipped
  after a failed run; a requested change was lost if a run stopped right after the return.

### S1/session-24: the portals read and act through the API (ADR-018 §5)

- **Added: the API data source** (`portal-kit/src/data/api/`), over the shared api-client as the
  signed-in person. A refusal carries the API's catalogued error code; anything else (unreachable,
  500, unknown code) goes to the error page.
- **Changed: the view models follow the contracts.** Reports gain site and visit dates, alerts the
  `cleared` status, recommendations a due date. Fields the API does not have (stock on hand, the
  agreement reference, an editable address) are gone. One rule for an open alert (open or
  acknowledged) everywhere.
- **Fixed before merge:** withdrawn recommendations shown as open; empty text on adverse-price and
  overdue-milestone alerts; a report period guessed on a list error or a back-dated visit; the
  investor alert tile counting only unacknowledged alerts.
- Session 24.1 (#69) corrected ADR-018's status after the merge.

### S1/session-23: a report names its contributors (ADR-026)

- **Added: `contributors` on `MonitoringReport`.** The people who drafted, edited, attached
  evidence to or submitted it, in the order they first contributed. Publish refuses each of them
  with `maker_checker_required`, so a portal can withhold the button instead of offering one the
  API will refuse.
- **Prudent-only.** Investors and investees get `[]`. The read query withholds them, not RLS: the
  column sits on a row the parties may read once the report is published.

### S1/session-22: the portal foundation (ADR-018)

- **Added: `packages/ui`** on the design tokens (Teal accent, Inter): buttons, fields, status pills,
  notices, cards, stat tiles, tables, money from kobo strings, and auth and app shells with a
  collapsible sidebar.
- **Added: `packages/portal-kit`**, by layer with subpath entry points: a sealed session cookie per
  portal (`ark_<portal>_session`, AES-256-GCM, HttpOnly, SameSite=Lax, Secure when deployed),
  Origin-checked form posts and safe return paths, admission per portal with wrong-portal,
  expired and suspended pages, and every screen for the three portals.
- **Added: the three portals**, first on a sample book (`PORTAL_DATA=demo`, development and test
  only) so the screens could be used before the API was wired; retired in session 25.
- **Added: rules that fail the build** — `server-only` on server modules, ESLint import zones per
  layer, portal-kit in the frontend-only dependency rule, and `no-orphans` across the repo.
- **Fixed before merge:** the GET status pages acted without re-checking the session, so a link
  from another site could sign a member out or revoke their API session.
- Session 22.1 (#67) corrected ADR-018's status after the merge.

### S1/session-21: security residual closure (ADR-036, ADR-037)

- **Fixed: the API role could read every tenant's password hashes and session tokens.** A new
  role, `prudent_auth`, is the only one with any privilege on the four authentication tables;
  Better Auth connects as it (`AUTH_DATABASE_URL`, required, a different role from
  `DATABASE_URL`). What the rest of the API needs from those tables goes through five narrow
  SECURITY DEFINER functions, each tenant-bound and returning no rows
  (`20270108090000_auth_role_isolation`).
- **Fixed: organization and audit reads failed open.** With a tenant but no organization in scope,
  the `organizations` and `audit_events` policies admitted the whole tenant. They now admit
  nothing; the flows that relied on it carry their scope (`20270108100000`).
- **Fixed: suspended, ended and archived people could still sign in and receive reset links.**
  Sign-in now answers `401 invalid_credentials` (as for a wrong password). A reset request answers
  `200` and sends nothing (as for an unknown email). Suspending or ending a membership, and
  suspending or archiving an organization, end the affected sessions and unused links at once. A
  completed reset retires the other outstanding links.
- **Fixed: a stranger could block someone's password resets for an hour.** The per-email limit is
  now per email _per caller_ (429 + `Retry-After` for that caller only), plus a silent cap of three
  links per account an hour.
- **Reset requests take the same path for every email.** Only the caller's own counters are awaited;
  the lookup, token and email happen afterwards, in a bounded background queue.
- **Expired rate-limit buckets are swept** by the worker: bounded batches, skip-locked, 24-hour
  retention (`20270108110000`). Its first body could delete past its bound under one query plan,
  and was corrected before merge (`20270108120000`).
- **Staging and production refuse insecure transport at boot:**
  - database URLs without `sslmode=verify-full`;
  - evidence on local disk;
  - `http` CORS origins and S3 endpoint;
  - plain SMTP.

  The server must also report each database connection as TLS 1.2+, at boot and on every readiness
  probe. `/health/ready` now checks the authentication connection too (`checks.authDatabase`).

- **Migrations are proven to apply without superuser** (`pnpm db:check-privileges`, in CI). An HSTS
  acceptance check for the deployed edge, `scripts/check-hsts.mjs`, has its rules tested in CI.
- **Fixed: the worker heartbeat could be read empty.** It was truncated before being rewritten, so
  the container healthcheck could read a healthy worker as stale. It is now written to a temporary
  file and renamed into place.
- **Deployment:** a third database login, `prudent_auth`, must exist before this version starts.
  For an existing local volume, see `docs/development/local-setup.md`.

### S1/session-20: security verification

- **Fixed: parallel sign-in guesses outran the per-account limit.** The limit was checked, then
  counted only after the password was verified, so thirty simultaneous guesses at one account were
  all answered. Each attempt is now counted atomically first; a correct password still clears it.
- **Fixed: the worker could read every tenant's audit trail** through a policy made for a feature
  never built. Migration `20270107090000_least_privilege` removes it, pins `pg_temp` last on
  `prudent_tenant_ids()` (a caller could shadow its table with a temporary one), and revokes PUBLIC
  execute on the same-tenant trigger function.
- **Fixed: production accepted the published placeholder `AUTH_SECRET`.** Staging and production
  now refuse placeholder or low-variety secrets and portal keys.
- **Every API response** carries `Cache-Control: no-store`, `nosniff`, `X-Frame-Options: DENY`, a
  deny-all CSP and `Referrer-Policy: no-referrer`.
- **The typed client can forward the end user's IP** (`portalKey`, `getClientIp`), so a portal's
  users are rate-limited separately instead of as one address.
- New tests for controls that existed untested: RLS on every tenant table from the catalog, draft
  evidence never reaching a party, per-IP limits on every public route, a raced reset link, accepting
  a revoked invitation, a suspended user. The verification record, with deferred items, is in
  `docs/security/security-foundation.md`.

### S1/session-19: backend readiness for the portals (ADR-035)

- **A typed client for every route**: `createPrudentApi(createPrudentClient(…))` in
  `@ark-prudent/api-client`, with request types from the contracts, every response validated, lists
  as `{ items, perPage, nextCursor }` plus `allPages()`, `{ data, replayed }` for idempotent writes,
  and evidence downloads as bytes with their file name. Proven against the built API by a new e2e
  suite that uses nothing else.
- **Lists that grow with the book page in SQL** (transactions, alerts, recommendations, reports, a
  transaction's activity): keyset on a fixed order, with the cursor carrying the database's own key
  text so rows sharing a millisecond are never skipped or repeated. **Cursors are now opaque** and a
  tampered one is a `400` on `cursor`; previously some lists took a raw id or sequence number.
  Milestones still page in memory, by design.
- **No reference can cross a tenant.** Migration `20270106090000_same_tenant_references` guards the
  42 references whose foreign key does not carry `tenant_id` (a foreign key is checked without
  row-level security). Before it, a direct database write could file an alert against another
  tenant's transaction or record another tenant's user as an actor; the API never did, and
  row-level security kept such rows invisible to the other tenant.
- The `monitoring.ts` contracts file is split into `primitives`, `transactions`, `reports` and
  `alerts`; every export keeps its name and stays importable from the package root.
- Decided: dashboards are composed from existing endpoints (no summary endpoint), and the alert
  sweep takes a lease row when a second API instance is deployed (ADR-032 gaps 3 and 5).
- Fixed: a forged cursor naming an impossible date (30 February) reached PostgreSQL and failed as a 500.

### S1/session-18: repayment reversal (ADR-034)

- **A repayment recorded in error can be reversed**, never edited:
  `POST /v1/transactions/:id/repayments/:repaymentId/reversal` with a reference and a reason, for
  Prudent administrators. It appends a compensating entry for the whole amount, so the outstanding
  principal, exposure and milestone progress go back up, and records `repayment.reversed`, which
  both parties see. Once per repayment, never a reversal, same transaction only, never dated before
  the repayment, never under a closed transaction — enforced by the database as well as the API
  (migration `20270105090000_repayment_reversal`). Idempotent by reference.
- `Repayment` gains `kind`, `reverses` and `reversedBy`; `amount` stays a positive magnitude.
- **Fixed: a transaction with a repayment or procurement milestone could not close.** Those
  milestones are computed and never stored as met, yet closure counted them as open work. Only an
  open activity milestone blocks closure now (migration
  `20270105090100_closure_counts_activity_milestones`; ADR-033 amended).
- **Fixed: shutdown could be force-killed mid alert sweep.** A sweep pass now stops taking tenants
  once shutdown begins, instead of shutdown waiting for a pass over every tenant.

### S1/session-17.1: closure hardening (ADR-033)

- **Alerts on a closed transaction change only by a true acknowledgement or resolution.** The
  database previously let a statement that acknowledged or resolved such an alert also change its
  severity or reading, or forge an acknowledgement. Migration
  `20270104090000_closed_alert_update_allowlist` allows exactly the fields the application writes
  for each, and nothing else.
- **Report and evidence history proven.** E2E: after closure the financing investor lists and reads
  the published and superseded reports, and downloads their evidence byte for byte (SHA-256
  checked); Prudent's review notes stay hidden; another investor gets 404; a grant ended otherwise
  stays blind after a later closure.
- ADR-033 status corrected: merged to develop in PR #13, not deployed.

### S1/session-17: closing a transaction, and the history it leaves (ADR-033)

- **Closing.** `POST /v1/transactions/:id/close` with a reason, for Prudent administrators. Refused
  with 409 while principal is outstanding (`transaction_principal_outstanding`, amount in `meta`) or
  while a milestone, a draft or submitted report or a recommendation is open
  (`transaction_open_work`, counts in `meta`). It ends the investor's access in the same database
  transaction and records `transaction.closed` and `access_grant.ended` in the audit trail.
- **Closed is final.** Nothing new is recorded under a closed transaction: repayments, amendments,
  milestones, reports, evidence, recommendations and alerts are refused with 409
  `transaction_closed`. Open alerts can still be acknowledged or resolved. Database triggers enforce
  this, and every closure rule, for every role including the schema owner.
- **History for the investor.** The investor whose access ended with the closure keeps read-only
  sight of the transaction and all its records: details, repayments, published reports and
  evidence, milestones, alerts, recommendations and activity. Access ended any other way still
  removes sight. The rule is in the application queries and in row-level security.
- **Market exposure** leaves closed transactions out; their stock is sold.
- **Contract.** `Transaction.closed` (`{at, by, reason}` or `null`); `AccessGrant.endKind`
  (`transaction_closed`, `access_ended` or `null`).
- **Migrations** `20270103090000_transaction_closure`, `20270103090100_closure_ends_active_access`,
  `20270103090200_closed_guard_field_access`. The first refuses to run while any transaction is
  already `closed`, since such a row has no closer or reason.
- **Docs corrected.** README status (the monitoring domain is built; CI has run) and the security
  gaps (four eyes and evidence uploads are built).

### S1/session-16: the backend before the portals (ADR-032)

- **People can leave.** Prudent administrators suspend, reactivate and end memberships, and change a
  member's role, each with a reason (`/v1/memberships/:id/...`). Suspending or ending signs the
  person out at once. Ended is final. Nobody changes their own membership, and the last active
  Prudent administrator cannot be removed or demoted. The database enforces both, with the
  administrators locked before they are counted, so two administrators demoting each other at once
  cannot both succeed.
- **History you can read.** `GET /v1/transactions/:id/activity` gives both parties a transaction's
  history with names. `GET /v1/audit` and `GET /v1/audit/verify` give administrators the tenant's
  audit trail and a check of its hash chain. Row-level security now decides who reads which audit
  entries: investors and investees see only party activity on their own transactions.
- **Queues across the book.** `GET /v1/reports?status=submitted` is the verification queue.
  `GET /v1/recommendations?status=open&overdue=true` lists the late actions.
- **Alerts from more than reports.**
  - Prudent's operators raise an alert from what they saw (`POST /v1/transactions/:id/alerts`).
  - Scheduled rules raise one when the market price falls more than the transaction's threshold
    below the projected sale price (high from twice the threshold or below the price paid), and one
    for each overdue milestone (high for a repayment).
  - Scheduled alerts update, clear and reopen as the condition changes. A simulated, stale or
    missing price never raises or clears one.
  - The rules run in the API every `ALERT_SWEEP_INTERVAL_SECONDS` (default 900), and on demand with
    `POST /v1/alerts/evaluate`.
  - `GET /v1/alerts?rule=` filters by rule.
  - **Contract change:** a `RiskAlert` now carries `title`, `detail`, `market`, `milestone` and
    `raisedBy`, and `latest`, `thresholdBps` and `cleared.report` may be `null`. No portal reads
    alerts yet.
- **Evidence in a bucket.** `EVIDENCE_STORAGE=s3` with the `S3_*` settings keeps evidence in a
  private S3-compatible bucket (Cloudflare R2 deployed; `adobe/s3mock` locally and in CI), with the
  same hash checks as on disk. A damaged object is refused, and repaired by re-uploading the file.
  The disk remains the default.
- **Fixed in-session, found by the integration test:** the first version of the per-rule alert
  CHECK let a manual alert through with no detail, because a CHECK passes when it evaluates to
  NULL. Migration `20270102110100_alert_origin_not_null` makes it NULL-safe.
- **Fixed in-session, found in review:**
  - The scheduled rules evaluated a whole tenant in one transaction and could deadlock with a report
    publication. Each transaction is now evaluated in its own short transaction, and gives up a lock
    wait before PostgreSQL's deadlock check. A busy transaction is reported as `skipped` and is
    picked up on the next run.
  - Two administrators demoting each other at once could deadlock, answered 500. Membership changes
    in a tenant are now serialized.
  - A resolved milestone alert kept counting days overdue, and a cleared alert lost the due date it
    was overdue against.
  - An audit cursor beyond the bigint range answered 500. It is now a 400.
  - The sweep now waits for a pass in progress before the database disconnects.
- The evidence-bucket e2e runs against a real bucket when `S3_TEST_*` is set, and deletes what it
  wrote. Run once against Cloudflare R2 (2026-12-25): passed.
- **Not built:** re-joining after an ended membership under the same email. Suspend anyone who may
  return.
- ADR-031's date corrected to 2026-12-25, and its status to merged (PR #10).

### S1/session-15: organization profiles and transaction amendments (ADR-031)

Closes assessment §3A, "create and manage investee profiles and transaction records", which no
earlier session had built (acceptance check A11).

- **Organization profiles.** Prudent operators record investees and investors: legal and trading
  name, country, CAC registration (type and number together; required for a Nigerian investee),
  tax ID, address, contact and, for an investee, the commodities it trades. No personal identifiers
  (BVN, NIN) are stored.
- **No duplicates.** One record per CAC registration and per legal name. A look-alike name ("KANO
  GRAINS LIMITED" against "Kano Grains Ltd") is held with `organization_possible_duplicate` until
  the caller confirms it is a different company.
- **Verification** records who checked the company against the register, when, and the reference;
  changing the name, registration or country clears it.
- **Lifecycle.** Administrators suspend (no new transactions, members refused), reactivate, and
  archive (read-only for good, refused while any transaction it is party to has principal
  outstanding). Nothing is deleted.
- **Self-service contact.** A member updates its own organization's contact details, and nothing
  else.
- **Transaction corrections and amendments.** `POST /v1/transactions/:id/amendments` records a
  correction (with a reason) or an agreed amendment (with its reference and effective date). Every
  changed term is kept old and new; both parties read the history. The investor never changes
  (`transaction_transfer_not_supported`); commodity, unit and start date are fixed once a report or
  repayment exists (`transaction_term_locked`); maturity and capital cannot move below what the
  record already holds. A change of terms without a correction or amendment is refused at commit by
  the database, for any writer.
- **Routes**: `POST /v1/organizations`; `PATCH /v1/organizations/:id` and `/:id/contact`;
  `POST /v1/organizations/:id/verify`, `/suspend`, `/reactivate`, `/archive`; `type` and `status`
  filters on `GET /v1/organizations`; `POST`/`GET /v1/transactions/:id/amendments`.
- **Fixed in-session, found by A11**: the first version of the organization read policy refused
  every investor and investee at sign-in, because a membership is resolved before an organization
  is set. A follow-up migration restores reads at that step only, with a regression test.
- **Hardened after the independent review**: a change of terms must be recorded field by field, old
  and new (any amendment row used to satisfy the database); an archived organization can never owe
  again through an amendment; opening a transaction locks its parties, so it cannot race a
  suspension or archive; an organization's country is correctable; concurrent key clashes are a
  409, not a 500; a contradicting registration prefix is refused.
- ADR-030 amended: a transaction's term can no longer move under an open milestone.
- **Deferred by design**: transfer to another investor, four-eyes approval, effective-dated terms,
  merging duplicates, amendment emails, CAC registry status, and the portal screens.

### S1/session-14: milestones (ADR-030)

- **Milestones agreed on a transaction**, in three kinds: a procurement volume, a cumulative
  principal repayment, or a commercial activity. Each has a title, a due date inside the
  transaction's term, and a target that fits its kind.
- **Progress comes from verified facts only.** Procurement reads the current published report (the
  same figure the verified metrics use). A repayment milestone is met on the date of the repayment
  that first reaches the target. An activity is confirmed by Prudent citing a published report on the
  same transaction. A draft never moves a milestone.
- **Status is computed when read**: `upcoming`, `overdue`, `achieved` or `cancelled`, with days to
  due, progress in basis points, the date it was met, whether that was late, and the report or
  repayment it rests on.
- **Prudent operators set, revise (with a reason, each old value audited), confirm and cancel.**
  Investors and investees read the milestones on their own transactions. Nothing is deleted.
- Seven routes: `POST`/`GET /v1/transactions/:id/milestones`, `GET /v1/milestones`,
  `GET`/`PATCH /v1/milestones/:id`, `POST /v1/milestones/:id/achieve` and `/cancel`. New error
  codes: `milestone_not_open`, `milestone_met_by_data`, `milestone_target_not_applicable`.
- **Guarded by the database** for any writer: CHECKs, the `prudent_guard_milestone` trigger, no
  delete, and RLS. The second migration closes a NULL-passing CHECK that the integration suite found.
  It runs in one transaction and refuses to deploy over targetless rows.
- **Hardened after the independent review**: the guard now refuses a milestone on another tenant's
  transaction (it used to skip its checks when RLS hid the row), checks the term only when the due
  date or target changes, locks the cited report, and keeps a canceller and a note with their
  status. The set audit entry carries the description.
- **Deferred:** an alert when a milestone becomes overdue (needs a scheduled job), and the screens.

### S1/session-13: one handler per use case, and a thin HTTP layer (ADR-029)

- **Every feature-module operation is a use case**: 46 handlers (23 commands, 23 queries) under
  `modules/<module>/application/use-cases/{commands,queries}/<name>/`, each a command or query class
  plus a handler implementing `IUseCase`. Controllers call them directly, with no bus.
- **Four layers per module**: `domain/`, `application/`, `infrastructure/` (repositories and SQL
  read models under `persistence/`) and `presentation/http/` (controllers, guards, decorators). The
  seven per-module services are gone. The shared ones (membership, audit trail, tenancy, session
  issuing) live under `application/`.
- **Enforced** by three new dependency-cruiser rules: feature controllers never import storage,
  use cases never import HTTP code, and a module root holds only its module file. The domain may not import application code.
  Each rule is proven by injection.
- **No behaviour change**: same routes, responses, error codes and audit entries. Two shared reads
  select more columns than the old inline queries, with the same results. The review found that the
  evidence timestamp was being taken after the storage write; it is now taken before it again, as
  it was. The existing tests are unchanged and pass. New handler unit tests pin the evidence order
  and timestamp and show that a replayed repayment writes nothing: unit 187, integration 93,
  e2e 97. Contracts gain the
  `PortfolioExposure`, `BookExposure` and `Membership` types for schemas that already existed.

### S1/session-12: commodity prices, freshness and valuation (ADR-028)

- **Prices from named public sources, no keys**: IMF Primary Commodity Prices (soybeans; lithium 99%
  battery grade), the CBN official NGN/USD rate, and open.er-api.com as a second FX source. Sesame
  has no free source and is **simulated**, labelled `SIMULATED` in the data itself.
- **Every value carries** its source and link, currency and unit, the period it describes, when we
  obtained it (`live`, recorded `snapshot`, or `generated`), its revision, and an **origin with no
  default**: `market`, `derived` (a deal priced off a benchmark's movement) or `simulated`.
- **Freshness per series cadence** (monthly 45 days, daily 2–4 days): `current` or `stale` with the
  age. Unavailable prices answer `null` with a reason, **never zero**. A failed fetch keeps the last
  real value and records the failure; **simulation is never a fallback** (database trigger).
- **The worker** (`MARKET_DATA_MODE=live|snapshot|off`) loads real responses recorded on 2026-12-25
  into empty series, so a fresh deployment shows honestly dated prices, then fetches each series by
  its cadence with retries and backoff. Observations are append-only with revisions.
- **Per transaction** (`GET /v1/transactions/:id/market`): price per unit with the FX conversion
  (period-average CBN rate) or the benchmark derivation; margin against procurement and projection;
  mark-to-market of the **verified** volume, cover and headroom against outstanding principal;
  −10/−20/−30% sensitivity; history. **Portfolio exposure by commodity** (`GET /v1/market/exposure`).
  Catalogue and observations: `GET /v1/market/series`, `/v1/market/series/:code/observations`.
- Database: migration `20261230090000_market_prices` (two global tables, CHECKs, origin guard,
  append-only, column-level grants, the catalogue rows).
- Review fixes: the worker stops between series on shutdown (bounded wait); an old FX rate from
  before a price's period marks the price stale (`rateStale`), and a worker without a success for
  20 days fetches history; converted and index prices round once, to kobo; exposure groups
  commodity and unit case-insensitively; a missing start rate is reported as such.
- Deferred: the adverse-price alert, a second commodity source, the portal screens.

### S1/session-11: risk alerts, recommendations and verified metrics (ADR-027)

- **Risk alerts (A2)**: publishing a report evaluates the procurement-shortfall rule **in the same
  database transaction**. Exact integer arithmetic; "exceeds" is strict; **medium** above the
  transaction's threshold, **high** at twice it or 10 points beyond it, whichever is larger. Alpha's 80 t of 100 t (20% against 10%) raises a high
  alert. Drafts and reports without a verified volume never touch alerts.
- **One unresolved alert per transaction and rule**, with an **observation per published report**
  (expected, verified, deviation, threshold, severity), append-only. Back within the threshold, the
  alert is **cleared, awaiting review**; a breach while cleared reopens it; only a person **resolves**
  it, with a reason. A resolved alert never changes; a later breach raises a new one.
- **Acknowledge and resolve** by Prudent staff (`409 alert_not_open`, `alert_already_resolved`).
  Alerts are visible to Prudent and both parties to the transaction, nobody else.
- **Recommendations (A10)**: recorded by Prudent operators with a priority, the responsible party and
  a due date (required for the investee), optionally linked to an alert; the investee responds once;
  only Prudent closes them (done with a note, or withdrawn with a reason); `overdue` is computed.
- **Verified metrics**: `GET /v1/transactions/:id` gains `verified` from the latest published report.
- Database: migration `20261229090000_risk_alerts_and_recommendations` (three tables, CHECKs, guard
  triggers, append-only, row-level security).
- Review fixes: a cleared alert stays cleared when the next published report is also compliant (the
  guard refused cleared → cleared and rolled back the publication; migration
  `20261229100000_alert_cleared_reobserved`); the alert rule and the verified figure follow the
  report for the latest PERIOD, so amending an older report moves neither; high needs at least 10
  points beyond the threshold, so a zero threshold no longer grades every shortfall high. Unit, integration (15) and end-to-end (17) tests;
  every guard shown to fail its test when removed.

### S1/session-10: monitoring reports, evidence and four-eyes publication (ADR-026)

- **Monitoring reports**: drafted by Prudent operators with a readable reference (`PMR-YYYY-NNNN`),
  the reporting period, visit dates, site, summary, verified volume and structured findings (declared
  versus verified quantity with a unit). `MonitoringReport` is an aggregate whose events are the audit
  entries.
- **Review**: submit; a verifier returns a report to draft with required remarks (Prudent-only), or
  publishes it stating whether issues were found. **Nobody who drafted, edited, added evidence to or
  submitted a report may publish it** (`403 maker_checker_required`), in the service and by a database
  `CHECK`.
- **Amendments**: a published report never changes. A correction is the next revision of the same
  reference, names the report it supersedes and says why; publishing it supersedes the original.
- **Evidence**: PDF, JPEG, PNG or WebP up to 10 MB, recognised by its bytes (`413`, `415`), stored by
  SHA-256 on the server disk (`EVIDENCE_DIR`), re-hashed on every download; optional capture time and
  location, each marked as recorded by the device or entered by a person.
- **Visibility**: investors and investees see published and superseded reports on transactions they
  can see, and nothing else (404); enforced in queries and by row-level security.
- Review fixes: non-ASCII evidence file names are kept intact (they were stored as mojibake); the
  database now requires submitters and evidence uploaders to be recorded as contributors, and refuses
  to supersede a report without a published amendment (migration
  `20261228100000_monitoring_four_eyes_coverage`); re-uploading a damaged evidence file repairs it,
  and files are flushed to disk before they become visible. The delete test now proves the
  append-only triggers instead of passing on a missing grant.
- The container image creates `/data/evidence` owned by the runtime user and sets `EVIDENCE_DIR` to
  it. Checked by building the image and uploading, downloading and re-downloading from a new container
  on the same volume.
- Tests: unit 106 → 126 (platform 71 → 91), integration 59 → 72, e2e 64 → 72.

### S1/session-9: review of the domain model

- Independent review of session 8: no defects in money, locking, error codes or responses. Three small
  behaviour changes that ADR-025 had called "unchanged" are now recorded as changes, and the canonical
  audit amount is pinned by a test. `AggregateRoot.domainEvents` returns a copy, so callers cannot
  empty the buffer. ADR-023 accepted by the owner. Unit tests 104 → 106.

### S1/session-8: the domain model (ADR-025)

- **Shared kernel** (`src/domain/base/`): `ValueObject`, `Id`, `Entity`, `AggregateRoot` with a
  domain-event buffer, and `DomainEvent`. **`Money`** is a value object (bigint plus currency; never
  negative, never above `BIGINT`, no mixed currencies).
- **Typed ids** (`TransactionId`, `RepaymentId`, `AccessGrantId`, `InvitationId`); new ids are
  UUIDv7.
- **`Transaction` aggregate** owns opening a transaction and recording a repayment (replay by
  reference, conflict on a changed reference, never beyond the outstanding principal), with
  `Repayment` as an entity inside it. **`Invitation`** is now an `AggregateRoot` too.
- **Domain events are the audit entries**: services pull them after saving and record them in the
  same database transaction. Audit names and payloads are unchanged.
- **Repositories**: interface and token in `domain/repositories/`, Prisma implementation in
  `infrastructure/`. Membership rules moved to `organizations/domain/`.
- New dependency rules `domain-is-pure` and `domain-types-only-from-database`.
- Two small behaviour changes, recorded in ADR-025: audit entries record amounts and invitation ids in
  their stored (canonical) form, and opening a transaction checks the caller's membership before the
  dates. Unit tests 85 → 104.

### S1/session-7: an organization has a `type`

- **Breaking:** `organization.kind` (`PRUDENT`, `INVESTOR`, `INVESTEE`) is now `organization.type`
  (`prudent`, `investor`, `investee`) in every response, and the error code `role_mismatch_kind` is
  now `role_mismatch_type`. `type` is how Stripe, Paystack and GitHub name a category; lowercase
  matches the roles and error codes beside it.
- **Migration** `20261227090000_organization_type`: renames the columns, rewrites the values, and
  carries them into every CHECK, RLS policy and function body. It also revokes `PUBLIC`'s execute
  right on the organization-type helper, which no other helper had.

### S1/session-6: authentication, invitations and the response envelope

- **Breaking — every response is enveloped (ADR-024):** `{status: true, message, data, meta?}` or
  `{status: false, message, code, fields?, meta?, retryable?, requestId}`. RFC 9457 problem details are
  gone. One error catalogue in `@ark-prudent/contracts`; field-level validation codes; framework
  messages never reach the client. `/health/*` is unchanged.
- **Breaking — money fields lose the `Kobo` suffix** (`capitalDeployed`, `amount`, …); still bigint
  digit strings. A JSON number is refused as `invalid_amount`.
- **Breaking — repayment replay:** status 200 with `Idempotent-Replayed: true`; the body is the
  repayment with its transaction nested, and the `replayed` field is gone.
- **Lists are paged** (`perPage`, `cursor`, `meta.nextCursor`); unknown query parameters are refused.
- **Authentication (ADR-013):** Better Auth 1.7.32 called from our own controllers (its handler is not
  mounted). `POST /v1/auth/sign-in`, `/sign-out`, `/password-reset`, `/password-reset/confirm`. Server
  sessions in Postgres: 30 min idle, 8 h absolute. Argon2id. No sign-up.
- **Invitations (ADR-018):** create, list, resend, revoke, lookup and accept. One-transaction accept
  under a row lock. The worker emails the link (SMTP; Mailpit locally) and then deletes it from the
  stored event. Password reset emails the same way and ends every session.
- **Rate limits:** Postgres fixed window per IP (IPv6 per /64) and per account (failed sign-ins only;
  a correct password clears them); `x-forwarded-for` trusted only with a portal key (`PORTAL_KEYS`),
  which is redacted from logs.
- **Removed:** the development token issuer (`POST /dev/auth/token`, `DEV_AUTH_ENABLED`), the JOSE
  verifier, `GET /v1/identity/me`, `AUTH_ISSUER`/`AUTH_JWKS_URL`, and the `role_mismatch` check.
- **New configuration:** `AUTH_SECRET` (required), `PORTAL_URL_*`, `PORTAL_KEYS`, `SESSION_*`,
  `AUTH_RATE_LIMIT_PER_IP`; worker `SMTP_URL`, `MAIL_FROM`; seed `SEED_PASSWORD`, `SEED_EMAIL_DOMAIN`.
- **Migration** `20261226090000_authentication`: `auth_user`, `auth_session`, `auth_account`,
  `auth_verification`, `invitations` (RLS, CHECKs, SECURITY DEFINER preview and accept functions),
  `rate_limit_buckets`.
- **Tests:** unit 62 → 85, integration 48 → 58, e2e 50 → 64; every e2e response is checked against the
  envelope.

### S1/session-5: organizations, transactions, repayments and exposure

- **Audit trail renamed** from `evidence_*` to `audit_*` by a new migration (the earlier ones are
  unchanged); `EvidenceService` is now `AuditTrailService`. "Evidence" is free for monitoring evidence.
- **Monitoring domain, first milestone (ADR-023):** organizations (Prudent, investor, investee),
  users, memberships, transactions, investor access grants and an append-only principal repayment
  ledger. Money is integer kobo.
- **Access:** token `sub` (stored as `users.external_id`, exposed as `externalId`) → user → membership → organization, resolved from the database on every
  request; client-supplied organization ids are never used. Explicit query predicates plus
  record-level RLS. An investee cannot end its investor's access while principal is outstanding.
- **APIs:** `/v1/me`, `/v1/organizations`, `/v1/transactions` (create, list, get, access grants,
  repayments), `/v1/portfolio/exposure`, `/v1/book/exposure`.
- **Sample data:** `pnpm db:seed` loads the assessment's book (exposure ₦80m / ₦50m / ₦50m; Investor A
  ₦130m, Investor B ₦50m; book ₦180m).
- **Renamed `subject` to `externalId`** (column `users.external_id`, migration
  `20261225130000_user_external_id`): the identity provider's id for a person. The dev token request
  now takes `externalId`; `GET /v1/identity/me` reports `externalId`; `GET /v1/me` no longer exposes
  it at all (clients use our `user.id`). The token's own `sub` claim is unchanged.
- **CI:** `workflow_dispatch` added; README no longer claims there is no remote.
- **Review hardening** (migration `20261225120000_review_hardening`): directory tables can only be
  written from a Prudent context (an investee could previously promote itself or suspend its
  investor); access ends only by status, with the ender checked against the grant's tenant; capital
  cannot reopen an obligation whose access has ended; a grant takes effect at creation, not at the
  start date; zero or out-of-range money is a 400, not a 500; concurrent duplicate creates give a 409;
  exposure routes check the organization kind; re-seeding is a no-op after repayments.
- Tests: 23 new integration tests (as the runtime role) and 24 new e2e tests.

### S1/session-4: scope cleanup to Prudent Monitoring

- The repository now describes one product: **Prudent Monitoring**, as defined by the Ark
  assessment (`docs/product/ark-assessment.md`, ADR-020 Accepted).
- Removed components that served an earlier, out-of-scope framing: the rule-engine port and its
  deny-all placeholder, the execution-gate and action-digest rules, the vote-and-quorum rules, the
  decision-outcome contract, the agent actor kind and the acting-agent claim, and the earlier
  research folder (ADR-012 Withdrawn).
- Roles realigned to the assessment: `prudent_admin`, `prudent_analyst`, `prudent_verifier`,
  `investor`, `investee`.
- Docs, ADRs, `AGENTS.md`, README and package descriptions rewritten to the product. The hash chain
  is described as the audit trail (ADR-010).
- No product features added.

### S1/session-3: the owner accepts the built decisions

- **Changed: eight ADRs move from Proposed to Accepted** now that what they describe is built and
  the owner has accepted it: ADR-004 (the worker as its own application context), ADR-005
  (PostgreSQL 17 and Prisma 7, pinned), ADR-006 (the shared database package), ADR-007 (tenant
  isolation by row-level security), ADR-008 (outbox, leased relay and inbox), ADR-015
  (TypeScript 6.0, not 7), ADR-016 (configuration) and ADR-021 (proof over assertion). The
  register and the architecture summary follow. Docs only.

### S1/session-2: standalone project and delivery workflow

- Decisions moved to one ADR per file under `docs/adrs/`, with `ADR-SEQUENCE.md` as the canonical
  register. Statuses restated in the register's vocabulary.
- ADR-022: session branches (`main` ← `develop` ← `S{n}/session-{m}-{slug}`), gradual commits,
  ADR status discipline, changelog-before-tag.
- Links to the never-written research documents 17, 18 and 20 become plain text.
- `AGENTS.md` gains the workflow; CI runs on pushes to `develop`.

### S1/session-1: repository foundation

- pnpm + Turborepo monorepo: `prudent-platform` (NestJS API), `prudent-worker` (no HTTP), and three
  Next.js portals, each independently buildable and deployable.
- Shared packages: contracts, validation, auth, database, api-client, ui, typescript-config,
  eslint-config.
- PostgreSQL foundation: row-level security with unprivileged runtime roles, an append-only
  hash-chained evidence log, a transactional outbox with a leased relay and inbox, and idempotency
  records.
- API foundation: authentication by default, default-deny authorization, problem details,
  correlation ids, health, OpenAPI. (Session 1 also included rule-engine and approval scaffolding,
  removed in session 4 as out of scope.)
- Development token issuer (`POST /dev/auth/token`, development and test only).
- Per-service dev commands (`pnpm dev:api`, `dev:worker`, `dev:admin`, `dev:investor`,
  `dev:investee`).
- Unit, integration and e2e suites; dependency-cruiser boundary rules; CI workflow (not yet run on
  GitHub); Dockerfiles; architecture, API, security and development docs; `AGENTS.md` and
  `CLAUDE.md`.
