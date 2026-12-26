import 'server-only';
import { redirect } from 'next/navigation.js';
import type { ActionResult, FormErrorCode } from '../data/types.js';
import {
  field,
  readContact,
  readNewReport,
  readRecommendation,
  readRepayment,
  readRequiredText,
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
