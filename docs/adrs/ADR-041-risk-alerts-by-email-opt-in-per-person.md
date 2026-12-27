# ADR-041: Risk alerts by email, opt-in per person, to exactly the people who may read the alert

**Status:** Accepted — built in S1/session-42 (ARK-37); email only, no webhook; running in the assessment demo, not in production
**Date:** 2026-12-26 · **Session:** S1/session-42
**Supersedes / amends:** amends ADR-027 (§Deferred by design, "Notifications (email) when an alert
is raised"): an alert raised by any of its four sources (ADR-032) now emails the people who asked
for it. Builds on ADR-008 (outbox, inbox), ADR-023 (record-level access) and ADR-007
(transaction-local RLS context).

## Context

- ARK-37: "Deliver risk alerts by email or webhook as they are raised, not only in the portal." A
  person who is not looking at the portal learns of a shortfall only when they next sign in.
- The worker already sends email from the outbox (invitations and password resets): SMTP through
  nodemailer, Mailpit locally, Brevo's SMTP relay when deployed, with the inbox making each consumer
  at-most-once per event.
- **The deployed demo's seeded accounts use `demo.arkprudent.app`, a domain with no mailbox.** Every
  send to one bounces at Brevo, and bounces damage the sending domain's reputation. Emailing every
  member by default would do exactly that on the first alert.
- Who may read an alert is already decided twice, consistently: the service predicate
  `visibleTransactions(member)` and the `risk_alerts` / `transactions` RLS policies (ADR-023, ADR-033
  for closed transactions). An email is a copy of the alert outside the portal, so it must reach no
  one those two would refuse.

## Decision

1. **Opt-in, default OFF, per person.** `notification_preferences` (one row per person who has
   chosen; no row means off). `GET /v1/me/notifications` and `PATCH /v1/me/notifications`
   `{alertEmails}` for any member, about themselves only. A portal page, **Notifications**, in the
   account menu of all three portals, turns it on or off.
2. **A person reads and writes only their own preference, in the database.** The API names the
   person transaction-locally in `app.user_id` (`prudent_current_user()`), as it names the
   organization in `app.organization_id`; the `own_preference` policy matches only that person's row
   in the current tenant, for reads and writes. Not even a Prudent administrator reads another
   person's choice. No DELETE grant: turning it off is the way out. The worker has no access.
3. **Candidates from the database, recipients from the read path.** In the transaction that raises
   an alert (all four sources: a published report, the scheduled price and milestone rules, a manual
   alert), `AlertEmailNotifier`:
   - lists the opted-in people who could sign in today through `prudent_alert_email_subscribers()`
     (SECURITY DEFINER, executable by `prudent_app` only): active user with an email, active
     membership in effect, current tenant;
   - for each of their organizations, narrows the transaction to that organization and reads the
     alert with **the same query `GET /v1/alerts/:id` uses** (`readAlerts`, which applies
     `visibleTransactions` on top of the RLS policies). An organization that is not active reads
     nothing (`prudent_current_org_type()` is null) and is skipped. Only people whose organization
     gets the alert back are emailed;
   - restores the raiser's organization scope, so the rest of the transaction is unchanged.

   There is no second definition of "who may see an alert" to drift from the first.

4. **One outbox event per recipient** (`alert.email_requested`), enqueued in the raising
   transaction. No alert, no email; and the worker's inbox (consumer `email:alert.email_requested`)
   makes a redelivered event send nothing, per person, whatever happens to the others.
5. **The email says little.** The rule (in words), the severity, the transaction's reference and
   when it was raised, a link to the alert on **the recipient's own portal** (`PORTAL_URL_*` by
   organization type) and a link to the Notifications page to turn it off. No amounts, volumes,
   prices, deviations, titles or details: those stay behind the sign-in. The link is not a credential,
   so, unlike an invitation's, it is kept on the stored event, including a dead one, so a parked
   alert email can be replayed. That is why the field is `alertLink`: the outbox strips `link` from
   a dead event, because there it carries a credential. The recipient is re-checked as exactly one
   address when the worker reads the event, not trusted from the row.
6. **Only raising sends.** Observations, clearing, re-opening and resolving do not email.

## Alternatives

- **Email every member by default.** Rejected: the demo's seeded addresses bounce, and a person who
  never asked for email should not get it.
- **One event per alert, recipients resolved by the worker.** Rejected: the worker would need to
  read memberships, preferences and the alert under each organization's RLS, which its role
  deliberately cannot (ADR-007, session 20), and one failed recipient would resend to the others on
  retry.
- **A SQL function that decides visibility.** Rejected: it would restate `visibleTransactions` and
  the policies in a third place. The definer function only lists candidates; reading the alert as
  each organization decides.
- **Webhooks.** Not built. They need per-organization endpoints, secrets, signing and retries with a
  delivery log, which email gets from the existing outbox. Nothing in this design prevents a second
  consumer of a per-organization event later.

## Consequences

- An alert raised on Alpha emails opted-in people at Prudent, Investor A and Alpha, and never
  Investor B or Horizon, whatever they chose.
- The raising transaction does a little more work (one definer call, and one read per opted-in
  organization). With nobody opted in it is one query.
- The emails are queued inside the raising transaction, so an error while fanning out (reading the
  alert under a recipient's scope, or writing the outbox) rolls the alert back too. That is the
  price of "no alert, no email, and no email without its alert"; nothing in the fan-out reads input.
- Preference changes are not in the audit trail: a personal delivery choice is not a record of the
  monitoring workflow.
- **Deliberately not built:**
  - webhooks;
  - emails for observations, clearing, re-opening and resolution;
  - digests, quiet hours and per-rule or per-severity choices;
  - a re-check at send time. A person who turns emails off, or loses access, after the alert is
    raised but before the worker sends (normally under a second) still gets that one email;
  - bounce handling. A hard bounce is logged by the provider; nothing turns the preference off
    automatically.
- `notification_preferences` has room for further choices as columns.

## Verification

- `tests/e2e/src/alert-emails.e2e.spec.ts`: built API and worker, real SMTP conversation. Default
  off; opt-in for yourself only; a manual alert on Alpha emails Prudent's administrator and Investor A
  and NOT Investor B or Horizon (opted in, cannot read it) nor Alpha's user or the analyst (can read
  it, not opted in); the emails carry the right portal link and none of the alert's title, detail or
  amount; one event per recipient; handing the worker the same events again sends nothing; a
  published shortfall emails the same people; turning it off stops it.
- `tests/integration/src/notification-preferences.int.spec.ts`: the `own_preference` policy (own row
  only, nothing without `app.user_id`, no writing another's, no cross-tenant person, no DELETE, no
  worker access) and the subscriber function (current tenant, opted-in, suspended or ended
  membership and suspended user excluded).
- `tests/integration/src/security-catalog.int.spec.ts`: `prudent_alert_email_subscribers` executable
  by `prudent_app` only.
- `apps/prudent-platform/src/modules/alerts/application/alert-email-notifier.spec.ts` and
  `apps/prudent-worker/src/email/*.spec.ts`: recipient filtering, scope restore, payload, template.
