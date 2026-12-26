import { redirect } from 'next/navigation.js';
import type { ActionResult } from './data/types.js';
import type { PortalId } from './portals.js';
import { safeReturnTo } from './request-checks.js';
import { requireMember } from './server.js';

/**
 * The form actions behind every button that changes something. Each portal re-exports the ones it
 * uses from a `'use server'` module, so Next checks the request's Origin before any of them runs.
 * Each one answers by redirecting back to the page that posted it, with a notice or error CODE in
 * the query: the page maps the code to its own words, so a crafted link cannot put text on it.
 */

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
}

function back(form: FormData, result: ActionResult, to?: string): never {
  const path = safeReturnTo(to ?? text(form, 'back'));
  const [base, query = ''] = path.split('?');
  const params = new URLSearchParams(query);
  params.delete('notice');
  params.delete('error');
  params.set(result.ok ? 'notice' : 'error', result.ok ? result.notice : result.error);
  redirect(`${base}?${params.toString()}`);
}

const PRIORITIES = ['high', 'medium', 'low'] as const;
const PARTIES = ['investee', 'prudent', 'investor'] as const;
const oneOf = <T extends string>(list: readonly T[], value: string, fallback: T): T =>
  (list as readonly string[]).includes(value) ? (value as T) : fallback;

export function formActions(portal: PortalId) {
  const data = async () => (await requireMember(portal)).data;
  return {
    async submitReport(form: FormData) {
      back(form, await (await data()).submitReport(text(form, 'id')));
    },
    async returnReport(form: FormData) {
      back(form, await (await data()).returnReport(text(form, 'id'), text(form, 'remarks')));
    },
    async publishReport(form: FormData) {
      back(form, await (await data()).publishReport(text(form, 'id'), text(form, 'issuesFound') === 'yes'));
    },
    async createReport(form: FormData) {
      const result = await (await data()).createReport({
        transactionId: text(form, 'transactionId'),
        visitDate: text(form, 'visitDate'),
        procuredVolume: Number(text(form, 'procuredVolume')),
        stockOnHand: Number(text(form, 'stockOnHand')),
        summary: text(form, 'summary'),
      });
      back(form, result, result.ok && result.id ? `/reports/${result.id}` : undefined);
    },
    async acknowledgeAlert(form: FormData) {
      back(form, await (await data()).acknowledgeAlert(text(form, 'id'), text(form, 'note')));
    },
    async resolveAlert(form: FormData) {
      back(form, await (await data()).resolveAlert(text(form, 'id'), text(form, 'note')));
    },
    async recordRepayment(form: FormData) {
      back(
        form,
        await (await data()).recordRepayment(text(form, 'transactionId'), {
          reference: text(form, 'reference'),
          amountNaira: text(form, 'amount'),
          receivedOn: text(form, 'receivedOn'),
        }),
      );
    },
    async addRecommendation(form: FormData) {
      back(
        form,
        await (await data()).addRecommendation(text(form, 'transactionId'), {
          title: text(form, 'title'),
          detail: text(form, 'detail'),
          priority: oneOf(PRIORITIES, text(form, 'priority'), 'medium'),
          responsible: oneOf(PARTIES, text(form, 'responsible'), 'investee'),
        }),
      );
    },
    async completeRecommendation(form: FormData) {
      back(form, await (await data()).completeRecommendation(text(form, 'id')));
    },
    async updateContact(form: FormData) {
      back(form, await (await data()).updateContact({ email: text(form, 'email'), phone: text(form, 'phone'), address: text(form, 'address') }));
    },
  };
}

/** What each action's notice or error code means, in words. */
export const ACTION_NOTICES: Record<string, string> = {
  report_submitted: 'Submitted for verification. A verifier who did not work on it can now publish it.',
  report_returned: 'Returned to its author with your remarks.',
  report_published: 'Published. The investor and investee can now read it, and the alert rules have run.',
  report_created: 'Saved as a draft. Only Prudent staff can see it.',
  alert_acknowledged: 'Alert acknowledged.',
  alert_resolved: 'Alert resolved.',
  repayment_recorded: 'Repayment recorded. Outstanding principal and exposure are updated.',
  recommendation_added: 'Recommendation recorded.',
  recommendation_done: 'Recommendation marked done.',
  contact_saved: 'Contact details saved.',
};

export const ACTION_ERRORS: Record<string, string> = {
  maker_checker_required: 'You worked on this report, so you cannot verify it. Another verifier must publish or return it.',
  forbidden: 'Your role cannot do that.',
  not_found: 'That record no longer exists, or you cannot see it.',
  report_not_draft: 'Only a draft can be submitted.',
  report_not_submitted: 'Only a submitted report can be published or returned.',
  remarks_required: 'Say what the author needs to change.',
  alert_not_open: 'This alert has already been acknowledged.',
  alert_already_resolved: 'This alert is already resolved.',
  note_required: 'Add a note saying how it was resolved.',
  transaction_closed: 'This transaction is closed; nothing new can be recorded under it.',
  invalid_amount: 'Enter an amount in naira, for example 5,000,000.',
  duplicate_reference: 'A repayment with that reference is already recorded.',
  repayment_exceeds_outstanding: 'That is more than the outstanding principal.',
  missing_fields: 'Fill in every required field.',
  invalid_volume: 'Volumes must be zero or more.',
  invalid_email: 'Enter a valid email address.',
  already_done: 'Already marked done.',
};
