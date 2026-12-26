import { ERROR_CATALOGUE } from '@ark-prudent/contracts';
import type { ActionError } from '../data/types.js';

/**
 * What an action's notice or error code says to a person. Pure data, so the pages can show it
 * without depending on the actions themselves (which pull in redirects and the session).
 */

/** What each action's notice or error code means, in words. */
export const ACTION_NOTICES: Record<string, string> = {
  report_submitted: 'Submitted for verification. A verifier who did not work on it can now publish it.',
  report_returned: 'Returned to its author with your remarks.',
  report_published: 'Published. The investor and investee can now read it, and the alert rules have run.',
  report_created: 'Saved as a draft. Only Prudent staff can see it.',
  report_updated: 'Draft saved.',
  report_amendment_created:
    'Correction started as a new draft. The published revision stays in force until this one is published.',
  finding_added: 'Finding added.',
  finding_removed: 'Finding removed.',
  evidence_attached: 'Evidence attached.',
  alert_acknowledged: 'Alert acknowledged.',
  alert_resolved: 'Alert resolved.',
  repayment_recorded: 'Repayment recorded. Outstanding principal and exposure are updated.',
  recommendation_added: 'Recommendation recorded.',
  recommendation_done: 'Recommendation marked done.',
  recommendation_withdrawn: 'Recommendation withdrawn.',
  organization_recorded: 'Organisation recorded. Check it against the register, then invite its people.',
  organization_updated: 'Profile saved. The old values and your reason are in the audit trail.',
  organization_verified: 'Recorded as checked against the register.',
  organization_suspended: 'Organisation suspended. Its members are refused until it is reactivated.',
  organization_reactivated: 'Organisation reactivated.',
  organization_archived_now: 'Organisation archived. It is read-only from now on.',
  invitation_sent: 'Invitation sent. The link works for 72 hours.',
  invitation_resent: 'Invitation sent again with a new link; the old one no longer works.',
  invitation_revoked: 'Invitation revoked. Its link no longer works.',
  role_changed: 'Role changed. It applies from their next request.',
  membership_suspended:
    'Membership suspended. Their sessions have ended and they are refused until reactivated.',
  membership_reactivated: 'Membership reactivated. They can sign in again.',
  membership_ended_now: 'Membership ended. Their sessions have ended; this cannot be undone.',
  transaction_opened:
    'Transaction opened. The investor can see it under its access agreement, and the investee sees its own.',
  transaction_corrected: 'Terms corrected. The old and new values are in the history.',
  transaction_amended: 'Amendment recorded. The old and new values are in the history.',
  transaction_closed: 'Transaction closed. Everyone keeps read-only sight of it.',
  repayment_reversed: 'Repayment reversed. The outstanding principal includes it again.',
  milestone_set: 'Milestone set. The investor and investee see it with its progress.',
  milestone_revised: 'Milestone revised. The change and its reason are in the audit trail.',
  milestone_confirmed: 'Milestone confirmed as achieved.',
  milestone_cancelled: 'Milestone cancelled.',
  recommendation_answered: 'Your response is recorded. Prudent sees it with the recommendation.',
  alert_raised: 'Alert raised. The investor and investee see it on their transaction.',
  alert_rules_run: 'The alert rules ran across the book. Anything they found is listed below.',
  contact_saved: 'Contact details saved.',
  alert_emails_on: 'Alert emails are on. You will get an email for each new risk alert you can see.',
  alert_emails_off: 'Alert emails are off.',
};

/**
 * The portal's own wording for the refusals a person can meet on these pages. Any other API code
 * falls back to the catalogue's message (actionErrorMessage), so a new API code is never shown as
 * a bare identifier. Keys are typed: a code the API does not have cannot be added here.
 */
export const ACTION_ERRORS: Partial<Record<ActionError, string>> = {
  maker_checker_required:
    'You worked on this report, so you cannot verify it. Another verifier must publish or return it.',
  forbidden: 'Your role cannot do that.',
  not_found: 'That record no longer exists, or you cannot see it.',
  report_not_editable: 'Only a draft can be changed or submitted.',
  report_not_submitted: 'Only a submitted report can be published or returned.',
  alert_not_open: 'This alert has already been acknowledged.',
  alert_already_resolved: 'This alert is already resolved.',
  transaction_closed: 'This transaction is closed; nothing new can be recorded under it.',
  reference_taken: 'That reference is already used. Choose another.',
  invalid_reference:
    'A reference is 3 to 40 capital letters, digits and hyphens, starting with a letter or digit.',
  invalid_phone: 'Enter a phone number in digits, with an optional leading +.',
  name_taken: 'An organisation with this name already exists.',
  registration_invalid:
    'A CAC registration is a type and a number of up to 8 digits together, for a Nigerian company; a Nigerian investee needs one.',
  role_not_for_organization: 'That role does not belong to this kind of organisation.',
  organization_possible_duplicate:
    'An organisation with a very similar name is already recorded. Check the list; if this is a different company, enter it again and tick “This is a different company”.',
  registration_taken: 'An organisation with this CAC registration is already recorded.',
  already_member: 'That person is already a member of this organisation.',
  invitation_pending: 'That person already has an invitation waiting. Resend it instead.',
  invitation_not_pending: 'That invitation has already been accepted or revoked.',
  role_mismatch_type: 'That role does not belong to this kind of organisation.',
  membership_ended: 'That membership has ended and cannot change.',
  membership_status_unchanged: 'The membership already has that status or role.',
  membership_self_change: 'You cannot change your own membership. Ask another administrator.',
  membership_last_admin:
    'This is the last active Prudent administrator. Make someone else an administrator first.',
  organization_status_unchanged: 'The organisation already has that status.',
  organization_has_outstanding_principal:
    'This organisation is party to a transaction with principal still outstanding, so it cannot be archived.',
  invalid_threshold: 'Enter the shortfall threshold as a percentage from 0 to 100, such as 10 or 12.5.',
  maturity_before_start: 'The maturity date is before the start date.',
  maturity_conflict:
    'The new maturity date is before the start, or before a repayment, a report period or an open milestone already recorded. See the transaction, then choose a later date or move the milestone first.',
  start_conflict: 'The new start date is after an open milestone’s due date. Move that milestone first.',
  capital_conflict:
    'The new capital is below the principal already repaid or a repayment milestone’s target, or it would reopen a settled obligation whose access has ended.',
  amendment_details_required: 'An amendment needs the agreement’s reference and the date it takes effect.',
  invalid_party: 'Choose an active investee and an active investor.',
  transaction_term_locked: 'The commodity, unit and start date are fixed once a report or repayment exists.',
  transaction_principal_outstanding: 'Principal is still outstanding. Record the repayments before closing.',
  transaction_open_work:
    'Something is still open: an activity milestone, a draft or submitted report, or a recommendation. Finish or cancel it first.',
  repayment_already_reversed: 'That repayment has already been reversed.',
  repayment_not_reversible: 'A reversal cannot itself be reversed. Record the repayment again instead.',
  organization_archived:
    'An organisation involved is archived, and an archived organisation is read-only: it cannot be changed or take on a new obligation.',
  repayment_exceeds_outstanding: 'That is more than the outstanding principal.',
  recommendation_not_open: 'This recommendation is already closed.',
  validation_failed: 'Some fields need attention.',
  // Checks the portal makes on the form itself.
  missing_fields: 'Fill in every required field.',
  invalid_amount: 'Enter an amount in naira, for example 5,000,000.',
  invalid_volume: 'Volumes must be zero or more.',
  due_date_required: 'An action for the investee needs a due date.',
  invalid_email: 'Enter a valid email address.',
  remarks_required: 'Say what the author needs to change.',
  note_required: 'Add a note saying how it was resolved or confirmed.',
  invalid_date: 'Enter dates as real calendar dates.',
  invalid_period: 'The period must start before it ends, and every visit must fall within it.',
  invalid_finding: 'Choose a category and severity, and give a unit with any quantity (up to 20 characters).',
  reason_required: 'Say why the published report is being corrected.',
  file_required: 'Choose a file to attach.',
  file_too_large: 'That file is over 10 MB.',
  file_type_not_allowed: 'Attach a PDF, JPEG, PNG or WEBP file.',
  stale_form: 'The report changed since this page loaded. Look again and retry.',
  response_required: 'Write your response first.',
  invalid_target:
    'Enter the target as a positive number: tonnes (or the transaction’s unit) for procurement, naira for repayment.',
  target_not_applicable:
    'Only a procurement milestone has a volume and only a repayment milestone an amount. Clear the other target.',
  due_outside_term: 'The due date must fall within the transaction’s term.',
  target_above_capital: 'A repayment target cannot exceed the capital deployed.',
  report_not_citable: 'Cite a published report on this transaction.',
  nothing_changed: 'Nothing would change. Edit a field before saving.',
  milestone_not_open: 'This milestone is final: it was confirmed or cancelled.',
  milestone_met:
    'The verified figures meet this milestone, so it cannot be cancelled. Revise it if its target or date was set wrong.',
  milestone_met_by_data:
    'A procurement or repayment milestone is met by verified data, not confirmed by hand.',
  too_long: 'That is longer than this field allows.',
  recommendation_already_answered: 'This recommendation already has your response; it can be given once.',
  report_changed: 'Someone changed this report at the same moment. Look again and retry.',
  report_already_amended: 'This report already has a correction in progress. Continue that one instead.',
  report_not_amendable: 'Only a published report can be corrected.',
};

export function actionErrorMessage(code: string): string | undefined {
  const own = (ACTION_ERRORS as Record<string, string | undefined>)[code];
  if (own) return own;
  return code in ERROR_CATALOGUE ? ERROR_CATALOGUE[code as keyof typeof ERROR_CATALOGUE].message : undefined;
}
