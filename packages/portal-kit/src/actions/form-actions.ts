import 'server-only';
import { redirect } from 'next/navigation.js';
import type { ActionResult, FormErrorCode } from '../data/types.js';
import {
  field,
  readAlert,
  readConfirmation,
  readMilestone,
  readMilestoneRevision,
  readInvitation,
  readNewOrganization,
  readNewTransaction,
  readOrganizationChange,
  readRoleChange,
  readReversal,
  readTermChange,
  readAmendment,
  readContact,
  readEvidence,
  readFinding,
  readNewReport,
  readReportContent,
  readRecommendation,
  readRepayment,
  readRequiredText,
  readShownFinding,
  type Parsed,
} from './forms.js';
import type { PortalId } from '../lib/portals.js';
import { safeReturnTo } from '../auth/request-checks.js';
import { requireMember } from '../server/member.js';

/**
 * The form actions behind every button that changes something. Each portal re-exports the ones it
 * uses from a `'use server'` module, so Next checks the request's Origin before any of them runs.
 *
 * An action is a public endpoint: anyone can POST to it, whatever the page offered. So each one
 *   1. reads and checks its form (forms.ts), refusing with a form code;
 *   2. resolves the caller again (requireMember), never trusting the page that rendered the button;
 *   3. asks the data source, which re-applies the API's rules: role, record visibility, state.
 * It answers by redirecting back with a notice or error CODE in the query: the page maps the code
 * to its own words, so a crafted link cannot put text on it.
 */

function back(form: FormData, result: ActionResult, to?: string): never {
  const path = safeReturnTo(to ?? field(form, 'back'));
  const [base, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.delete('notice');
  params.delete('error');
  params.set(result.ok ? 'notice' : 'error', result.ok ? result.notice : result.error);
  redirect(`${base}?${params.toString()}`);
}

/** The form's problem as an action result, or the parsed value to carry on with. */
function refused<T>(parsed: Parsed<T>): parsed is { ok: false; error: FormErrorCode } {
  return !parsed.ok;
}

export function formActions(portal: PortalId) {
  const data = async () => (await requireMember(portal)).data;
  return {
    async submitReport(form: FormData) {
      back(form, await (await data()).submitReport(field(form, 'id')));
    },
    async returnReport(form: FormData) {
      const remarks = readRequiredText(form, 'remarks', 'remarks_required');
      if (refused(remarks)) return back(form, remarks);
      back(form, await (await data()).returnReport(field(form, 'id'), remarks.value));
    },
    async publishReport(form: FormData) {
      back(form, await (await data()).publishReport(field(form, 'id'), field(form, 'issuesFound') === 'yes'));
    },
    async createReport(form: FormData) {
      const input = readNewReport(form);
      if (refused(input)) return back(form, input);
      const result = await (await data()).createReport(input.value);
      back(form, result, result.ok && result.id ? `/reports/${result.id}` : undefined);
    },
    async updateReport(form: FormData) {
      const input = readReportContent(form);
      if (refused(input)) return back(form, input);
      const id = field(form, 'id');
      // The version the page was read at: without it, two people editing the same draft lose one save.
      const expected = field(form, 'expectedUpdatedAt');
      if (!expected) return back(form, { ok: false, error: 'stale_form' });
      const result = await (await data()).updateReport(id, input.value, expected);
      back(form, result, result.ok ? `/reports/${id}` : undefined);
    },
    async amendReport(form: FormData) {
      const input = readAmendment(form);
      if (refused(input)) return back(form, input);
      const { previousId, ...amendment } = input.value;
      const result = await (await data()).amendReport(previousId, amendment);
      back(form, result, result.ok && result.id ? `/reports/${result.id}` : undefined);
    },
    async addFinding(form: FormData) {
      const finding = readFinding(form, 'finding.');
      if (refused(finding)) return back(form, finding);
      back(form, await (await data()).addFinding(field(form, 'id'), finding.value));
    },
    async removeFinding(form: FormData) {
      // The finding as the page showed it rides along, so a list that changed meanwhile is caught.
      const expected = readShownFinding(form, 'expected.');
      const index = Number(field(form, 'index'));
      if (refused(expected) || !Number.isInteger(index) || index < 0)
        return back(form, { ok: false, error: 'stale_form' });
      back(form, await (await data()).removeFinding(field(form, 'id'), index, expected.value));
    },
    async attachEvidence(form: FormData) {
      const input = readEvidence(form);
      if (refused(input)) return back(form, input);
      back(form, await (await data()).attachEvidence(field(form, 'id'), input.value.file, input.value.kind));
    },
    async acknowledgeAlert(form: FormData) {
      back(form, await (await data()).acknowledgeAlert(field(form, 'id'), field(form, 'note')));
    },
    async resolveAlert(form: FormData) {
      const note = readRequiredText(form, 'note', 'note_required');
      if (refused(note)) return back(form, note);
      back(form, await (await data()).resolveAlert(field(form, 'id'), note.value));
    },
    async recordRepayment(form: FormData) {
      const input = readRepayment(form);
      if (refused(input)) return back(form, input);
      const { transactionId, ...repayment } = input.value;
      back(form, await (await data()).recordRepayment(transactionId, repayment));
    },
    async addRecommendation(form: FormData) {
      const input = readRecommendation(form);
      if (refused(input)) return back(form, input);
      const { transactionId, ...recommendation } = input.value;
      back(form, await (await data()).addRecommendation(transactionId, recommendation));
    },
    async createOrganization(form: FormData) {
      const input = readNewOrganization(form);
      if (refused(input)) return back(form, input);
      const result = await (await data()).createOrganization(input.value);
      back(form, result, result.ok && result.id ? `/organizations/${result.id}` : undefined);
    },
    async updateOrganization(form: FormData) {
      const input = readOrganizationChange(form);
      if (refused(input)) return back(form, input);
      const id = field(form, 'id');
      const result = await (await data()).updateOrganization(id, input.value);
      back(form, result, result.ok ? `/organizations/${id}` : undefined);
    },
    async verifyOrganization(form: FormData) {
      const reference = field(form, 'reference').trim();
      if (!reference) return back(form, { ok: false, error: 'missing_fields' });
      if (reference.length > 120) return back(form, { ok: false, error: 'too_long' });
      back(form, await (await data()).verifyOrganization(field(form, 'id'), reference));
    },
    async setOrganizationStatus(form: FormData) {
      const to = field(form, 'to');
      if (to !== 'suspend' && to !== 'reactivate' && to !== 'archive')
        return back(form, { ok: false, error: 'missing_fields' });
      const reason = readRequiredText(form, 'reason', 'reason_required');
      if (refused(reason)) return back(form, reason);
      if (reason.value.length > 1000) return back(form, { ok: false, error: 'too_long' });
      back(form, await (await data()).setOrganizationStatus(field(form, 'id'), to, reason.value));
    },
    async invite(form: FormData) {
      const input = readInvitation(form);
      if (refused(input)) return back(form, input);
      back(form, await (await data()).invite(input.value));
    },
    async resendInvitation(form: FormData) {
      back(form, await (await data()).resendInvitation(field(form, 'id')));
    },
    async revokeInvitation(form: FormData) {
      back(form, await (await data()).revokeInvitation(field(form, 'id')));
    },
    async changeRole(form: FormData) {
      const input = readRoleChange(form);
      if (refused(input)) return back(form, input);
      const { membershipId, role, reason } = input.value;
      back(form, await (await data()).changeRole(membershipId, role, reason));
    },
    async setMembershipStatus(form: FormData) {
      const to = field(form, 'to');
      if (to !== 'suspend' && to !== 'reactivate' && to !== 'end')
        return back(form, { ok: false, error: 'missing_fields' });
      const reason = readRequiredText(form, 'reason', 'reason_required');
      if (refused(reason)) return back(form, reason);
      if (reason.value.length > 1000) return back(form, { ok: false, error: 'too_long' });
      back(form, await (await data()).setMembershipStatus(field(form, 'membershipId'), to, reason.value));
    },
    async createTransaction(form: FormData) {
      const input = readNewTransaction(form);
      if (refused(input)) return back(form, input);
      const result = await (await data()).createTransaction(input.value);
      back(form, result, result.ok && result.id ? `/transactions/${result.id}` : undefined);
    },
    async amendTransaction(form: FormData) {
      const input = readTermChange(form);
      if (refused(input)) return back(form, input);
      const id = field(form, 'id');
      const result = await (await data()).amendTransaction(id, input.value);
      back(form, result, result.ok ? `/transactions/${id}?tab=history` : undefined);
    },
    async closeTransaction(form: FormData) {
      const reason = readRequiredText(form, 'reason', 'reason_required');
      if (refused(reason)) return back(form, reason);
      if (reason.value.length > 500) return back(form, { ok: false, error: 'too_long' });
      back(form, await (await data()).closeTransaction(field(form, 'id'), reason.value));
    },
    async reverseRepayment(form: FormData) {
      const input = readReversal(form);
      if (refused(input)) return back(form, input);
      const { transactionId, repaymentId, ...reversal } = input.value;
      back(form, await (await data()).reverseRepayment(transactionId, repaymentId, reversal));
    },
    async setMilestone(form: FormData) {
      const input = readMilestone(form);
      if (refused(input)) return back(form, input);
      const { transactionId, ...milestone } = input.value;
      const result = await (await data()).setMilestone(transactionId, milestone);
      back(form, result, result.ok && result.id ? `/milestones/${result.id}` : undefined);
    },
    async reviseMilestone(form: FormData) {
      const input = readMilestoneRevision(form);
      if (refused(input)) return back(form, input);
      const id = field(form, 'id');
      const result = await (await data()).reviseMilestone(id, input.value);
      back(form, result, result.ok ? `/milestones/${id}` : undefined);
    },
    async confirmMilestone(form: FormData) {
      const input = readConfirmation(form);
      if (refused(input)) return back(form, input);
      back(
        form,
        await (await data()).confirmMilestone(field(form, 'id'), input.value.reportId, input.value.note),
      );
    },
    async cancelMilestone(form: FormData) {
      const reason = readRequiredText(form, 'reason', 'reason_required');
      if (refused(reason)) return back(form, reason);
      back(form, await (await data()).cancelMilestone(field(form, 'id'), reason.value));
    },
    async raiseAlert(form: FormData) {
      const input = readAlert(form);
      if (refused(input)) return back(form, input);
      const { transactionId, ...alert } = input.value;
      const result = await (await data()).raiseAlert(transactionId, alert);
      back(form, result, result.ok && result.id ? `/alerts/${result.id}` : undefined);
    },
    async runAlertRules(form: FormData) {
      back(form, await (await data()).runAlertRules());
    },
    async withdrawRecommendation(form: FormData) {
      const reason = readRequiredText(form, 'reason', 'reason_required');
      if (refused(reason)) return back(form, reason);
      back(form, await (await data()).withdrawRecommendation(field(form, 'id'), reason.value));
    },
    async respondToRecommendation(form: FormData) {
      const response = readRequiredText(form, 'response', 'response_required');
      if (refused(response)) return back(form, response);
      back(form, await (await data()).respondToRecommendation(field(form, 'id'), response.value));
    },
    async completeRecommendation(form: FormData) {
      const note = readRequiredText(form, 'note', 'note_required');
      if (refused(note)) return back(form, note);
      back(form, await (await data()).completeRecommendation(field(form, 'id'), note.value));
    },
    async updateContact(form: FormData) {
      const input = readContact(form);
      if (refused(input)) return back(form, input);
      back(form, await (await data()).updateContact(input.value));
    },
    async updateNotifications(form: FormData) {
      // The button says what to set, so a stale page can only ask for what its button showed.
      const choice = field(form, 'alertEmails');
      if (choice !== 'on' && choice !== 'off') return back(form, { ok: false, error: 'missing_fields' });
      back(form, await (await data()).updateNotificationPreferences({ alertEmails: choice === 'on' }));
    },
  };
}
