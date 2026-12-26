import type { FormErrorCode, Kobo } from '../data/types.js';

/**
 * Reading a submitted form into what a data source accepts. A server action is a public endpoint
 * (anyone can POST to it, whatever the page offered), so every field is checked HERE, the same way
 * for the sample book and for the API. Pure: no Next, no I/O, so it is unit-tested directly.
 *
 * Each reader returns the parsed input, or the code of the first problem.
 */
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: FormErrorCode };

const fail = (error: FormErrorCode): { ok: false; error: FormErrorCode } => ({ ok: false, error });
const okay = <T>(value: T): Parsed<T> => ({ ok: true, value });

/** A form field as text: a missing field or a file upload reads as ''. */
export function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in YYYY-MM-DD ("2026-02-30" is not one). */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Naira as typed by a person ("5,000,000", "₦1,250.50") to kobo, exactly: integer arithmetic on
 * the digits, never a float. Undefined for anything else, including more than two decimals.
 */
export function parseNaira(input: string): Kobo | undefined {
  const clean = input.replace(/[₦,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return undefined;
  const [whole, frac = ''] = clean.split('.');
  return (BigInt(whole!) * 100n + BigInt(frac.padEnd(2, '0'))).toString();
}

export function readRepayment(
  form: FormData,
): Parsed<{ transactionId: string; reference: string; amount: Kobo; receivedOn: string }> {
  const reference = field(form, 'reference').trim();
  const receivedOn = field(form, 'receivedOn');
  if (!reference || !receivedOn) return fail('missing_fields');
  if (!isIsoDate(receivedOn)) return fail('missing_fields');
  const amount = parseNaira(field(form, 'amount'));
  if (amount === undefined || BigInt(amount) <= 0n) return fail('invalid_amount');
  return okay({ transactionId: field(form, 'transactionId'), reference, amount, receivedOn });
}

export function readNewReport(form: FormData): Parsed<{
  transactionId: string;
  visitDate: string;
  siteLocation: string;
  verifiedVolume: number;
  summary: string;
}> {
  const summary = field(form, 'summary').trim();
  const siteLocation = field(form, 'siteLocation').trim();
  const visitDate = field(form, 'visitDate');
  if (!summary || !siteLocation || !isIsoDate(visitDate)) return fail('missing_fields');
  const raw = field(form, 'verifiedVolume').trim();
  const verifiedVolume = raw === '' ? NaN : Number(raw);
  if (!Number.isFinite(verifiedVolume) || verifiedVolume < 0) return fail('invalid_volume');
  return okay({
    transactionId: field(form, 'transactionId'),
    visitDate,
    siteLocation,
    verifiedVolume,
    summary,
  });
}

/** Text a person must write: remarks on a return, the reason an alert is resolved, how a recommendation was met. */
export function readRequiredText(
  form: FormData,
  name: string,
  error: 'remarks_required' | 'note_required',
): Parsed<string> {
  const text = field(form, name).trim();
  return text ? okay(text) : fail(error);
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function readContact(form: FormData): Parsed<{ email: string; phone: string }> {
  const email = field(form, 'email').trim();
  const phone = field(form, 'phone').trim();
  if (!EMAIL.test(email)) return fail('invalid_email');
  if (!phone) return fail('missing_fields');
  return okay({ email, phone });
}

const PRIORITIES = ['high', 'medium', 'low'] as const;
const PARTIES = ['investee', 'prudent', 'investor'] as const;
const oneOf = <T extends string>(list: readonly T[], value: string): T | undefined =>
  (list as readonly string[]).includes(value) ? (value as T) : undefined;

export function readRecommendation(form: FormData): Parsed<{
  transactionId: string;
  title: string;
  detail: string;
  priority: (typeof PRIORITIES)[number];
  responsible: (typeof PARTIES)[number];
  dueDate?: string;
}> {
  const title = field(form, 'title').trim();
  // The API refuses an empty action, so the form does too, before asking.
  const detail = field(form, 'detail').trim();
  // A value outside the list is a crafted post, not a slip: refuse it rather than guess.
  const priority = oneOf(PRIORITIES, field(form, 'priority'));
  const responsible = oneOf(PARTIES, field(form, 'responsible'));
  if (!title || !detail || !priority || !responsible) return fail('missing_fields');
  const due = field(form, 'dueDate').trim();
  if (due && !isIsoDate(due)) return fail('missing_fields');
  // The API's rule (CreateRecommendationRequestSchema): an action for the investee needs a due date.
  if (responsible === 'investee' && !due) return fail('due_date_required');
  return okay({
    transactionId: field(form, 'transactionId'),
    title,
    detail,
    priority,
    responsible,
    ...(due ? { dueDate: due } : {}),
  });
}
