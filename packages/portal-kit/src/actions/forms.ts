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
  procuredVolume: number;
  stockOnHand: number;
  summary: string;
}> {
  const summary = field(form, 'summary').trim();
  const visitDate = field(form, 'visitDate');
  if (!summary || !isIsoDate(visitDate)) return fail('missing_fields');
  const volume = (name: string) => {
    const raw = field(form, name).trim();
    const n = raw === '' ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const procuredVolume = volume('procuredVolume');
  const stockOnHand = volume('stockOnHand');
  if (procuredVolume === undefined || stockOnHand === undefined) return fail('invalid_volume');
  return okay({
    transactionId: field(form, 'transactionId'),
    visitDate,
    procuredVolume,
    stockOnHand,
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
export function readContact(form: FormData): Parsed<{ email: string; phone: string; address: string }> {
  const email = field(form, 'email').trim();
  const phone = field(form, 'phone').trim();
  const address = field(form, 'address').trim();
  if (!EMAIL.test(email)) return fail('invalid_email');
  if (!phone || !address) return fail('missing_fields');
  return okay({ email, phone, address });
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
}> {
  const title = field(form, 'title').trim();
  // A value outside the list is a crafted post, not a slip: refuse it rather than guess.
  const priority = oneOf(PRIORITIES, field(form, 'priority'));
  const responsible = oneOf(PARTIES, field(form, 'responsible'));
  if (!title || !priority || !responsible) return fail('missing_fields');
  return okay({
    transactionId: field(form, 'transactionId'),
    title,
    detail: field(form, 'detail').trim(),
    priority,
    responsible,
  });
}
