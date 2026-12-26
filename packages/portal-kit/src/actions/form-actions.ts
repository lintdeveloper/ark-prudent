import 'server-only';
import { redirect } from 'next/navigation.js';
import type { ActionResult, FormErrorCode } from '../data/types.js';
import {
  field,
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
      const result = await (await data()).updateReport(id, input.value);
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
  };
}
