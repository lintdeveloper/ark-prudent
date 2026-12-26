import { EVIDENCE_CONTENT_TYPES, EVIDENCE_MAX_BYTES } from '@ark-prudent/contracts';
import type {
  EvidenceKind,
  FindingCategory,
  FindingSeverity,
  FindingView,
  FormErrorCode,
  Kobo,
  MilestoneInput,
  MilestoneRevision,
  ReportContentInput,
} from '../data/types.js';

/**
 * Reading a submitted form into what the API accepts. A server action is a public endpoint (anyone
 * can POST to it, whatever the page offered), so every field is checked HERE before the API is
 * asked. Pure: no Next, no I/O, so it is unit-tested directly.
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
  error: 'remarks_required' | 'note_required' | 'reason_required' | 'response_required',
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
  alertId?: string;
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
    ...(field(form, 'alertId') ? { alertId: field(form, 'alertId') } : {}),
  });
}

const ALERT_SEVERITIES = ['medium', 'high'] as const;
/** A manual alert: what Prudent saw, in a title and an account, at a severity. */
export function readAlert(
  form: FormData,
): Parsed<{ transactionId: string; title: string; detail: string; severity: 'medium' | 'high' }> {
  const transactionId = field(form, 'transactionId');
  const title = field(form, 'title').trim();
  const detail = field(form, 'detail').trim();
  const severity = oneOf(ALERT_SEVERITIES, field(form, 'severity'));
  if (!transactionId || !title || !detail || !severity) return fail('missing_fields');
  if (title.length > 200 || detail.length > 4000) return fail('too_long');
  return okay({ transactionId, title, detail, severity });
}

const DECIMAL = /^\d{1,12}(\.\d{1,3})?$/;
/** A quantity as typed ("1,250.5 t" is not one): digits with up to 3 decimals, the API's format. */
export function readDecimal(input: string): string | undefined {
  const clean = input.replace(/[,\s]/g, '');
  return DECIMAL.test(clean) ? clean : undefined;
}

/** The longest a site visit's dates may run: the API caps a report at 31 visit dates. */
const MAX_VISITS = 31;

/**
 * A report's content: its period, the visits within it, the site, the volume and the summary.
 * Visit dates come as repeated `visitDate` fields; blanks are skipped and duplicates merged.
 */
export function readReportContent(form: FormData): Parsed<ReportContentInput> {
  const summary = field(form, 'summary').trim();
  const siteLocation = field(form, 'siteLocation').trim();
  const periodStart = field(form, 'periodStart');
  const periodEnd = field(form, 'periodEnd');
  const dates = form.getAll('visitDate').filter((v): v is string => typeof v === 'string' && v !== '');
  if (!summary || !siteLocation || !periodStart || !periodEnd || dates.length === 0)
    return fail('missing_fields');
  if (![periodStart, periodEnd, ...dates].every(isIsoDate)) return fail('invalid_date');
  if (periodStart > periodEnd) return fail('invalid_period');
  const visitDates = [...new Set(dates)].sort();
  if (visitDates.length > MAX_VISITS || visitDates.some((d) => d < periodStart || d > periodEnd))
    return fail('invalid_period');
  const rawVolume = field(form, 'verifiedVolume').trim();
  const verifiedVolume = rawVolume === '' ? null : readDecimal(rawVolume);
  if (verifiedVolume === undefined) return fail('invalid_volume');
  return okay({ periodStart, periodEnd, visitDates, siteLocation, summary, verifiedVolume });
}

/** An amendment: the content plus the reason the published revision is being corrected. */
export function readAmendment(
  form: FormData,
): Parsed<ReportContentInput & { amendmentReason: string; previousId: string }> {
  const parsed = readReportContent(form);
  if (!parsed.ok) return parsed;
  const amendmentReason = field(form, 'amendmentReason').trim();
  if (!amendmentReason) return fail('reason_required');
  return okay({ ...parsed.value, amendmentReason, previousId: field(form, 'supersedesReportId') });
}

const CATEGORIES: readonly FindingCategory[] = [
  'procurement',
  'storage',
  'logistics',
  'sales',
  'compliance',
  'other',
];
const SEVERITIES: readonly FindingSeverity[] = ['low', 'medium', 'high'];
const optional = (form: FormData, name: string) => field(form, name).trim() || null;

/**
 * One finding, field by field as the API takes it. A quantity needs a unit (the API's rule, checked
 * here first so the person is told which field). Field names carry a prefix (`finding.`) so the
 * form can sit next to others on the same page.
 */
export function readFinding(form: FormData, prefix = ''): Parsed<FindingView> {
  const get = (name: string) => field(form, `${prefix}${name}`).trim();
  const category = get('category') as FindingCategory;
  const severity = get('severity') as FindingSeverity;
  const note = get('note');
  if (!note || !category || !severity) return fail('missing_fields');
  if (!CATEGORIES.includes(category) || !SEVERITIES.includes(severity)) return fail('invalid_finding');
  const quantity = (name: string): string | null | undefined => {
    const raw = get(name);
    return raw === '' ? null : readDecimal(raw);
  };
  const declaredQuantity = quantity('declaredQuantity');
  const verifiedQuantity = quantity('verifiedQuantity');
  if (declaredQuantity === undefined || verifiedQuantity === undefined) return fail('invalid_volume');
  const measured = declaredQuantity !== null || verifiedQuantity !== null;
  // The form pre-fills the unit; with no quantity it measures nothing, so it is not recorded.
  const unit = measured ? optional(form, `${prefix}unit`) : null;
  if (measured && unit === null) return fail('invalid_finding');
  if (note.length > 2000 || (unit?.length ?? 0) > 20) return fail('invalid_finding');
  const condition = optional(form, `${prefix}condition`);
  if ((condition?.length ?? 0) > 500) return fail('invalid_finding');
  return okay({ category, severity, note, declaredQuantity, verifiedQuantity, unit, condition });
}

const KINDS: readonly EvidenceKind[] = ['document', 'photo', 'inspection_report'];
const ALLOWED_TYPES: readonly string[] = EVIDENCE_CONTENT_TYPES;

/**
 * An evidence file. The size and declared type are checked here so a person hears it from the
 * form; the API checks both again and sniffs the actual bytes, which is the check that counts.
 */
export function readEvidence(form: FormData): Parsed<{ file: File; kind: EvidenceKind }> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return fail('file_required');
  if (file.size > EVIDENCE_MAX_BYTES) return fail('file_too_large');
  if (file.type && !ALLOWED_TYPES.includes(file.type)) return fail('file_type_not_allowed');
  const kind = field(form, 'kind') as EvidenceKind;
  if (!KINDS.includes(kind)) return fail('missing_fields');
  return okay({ file, kind });
}

/**
 * A finding as the PAGE rendered it (hidden `expected.` fields), read back verbatim to compare with
 * the API's copy: no entry rules, since the finding may have been written by another client under
 * the API's rules (a unit with no quantity, 15 integer digits). Only a category, a severity and a
 * note are required; an empty field is null, as the page renders null.
 */
export function readShownFinding(form: FormData, prefix: string): Parsed<FindingView> {
  const get = (name: string) => field(form, `${prefix}${name}`);
  const nullable = (name: string) => get(name) || null;
  const category = get('category') as FindingCategory;
  const severity = get('severity') as FindingSeverity;
  const note = get('note');
  if (!CATEGORIES.includes(category) || !SEVERITIES.includes(severity) || !note) return fail('stale_form');
  return okay({
    category,
    severity,
    note,
    declaredQuantity: nullable('declaredQuantity'),
    verifiedQuantity: nullable('verifiedQuantity'),
    unit: nullable('unit'),
    condition: nullable('condition'),
  });
}

const MILESTONE_KINDS = ['procurement', 'repayment', 'activity'] as const;

/** A positive volume, canonical ("100.500" and "100.5" are one value), or undefined. */
function positiveVolume(input: string): string | undefined {
  const v = readDecimal(input);
  if (v === undefined || !/[1-9]/.test(v)) return undefined;
  const whole = v.replace(/^0+(?=\d)/, '');
  return whole.includes('.') ? whole.replace(/0+$/, '').replace(/\.$/, '') : whole;
}

function positiveAmount(input: string): Kobo | undefined {
  const k = parseNaira(input);
  return k !== undefined && BigInt(k) > 0n ? k : undefined;
}

/**
 * A new milestone. Each kind has its own target and only that one: a volume for procurement, an
 * amount for repayment, none for an activity. A target typed for another kind is refused, not
 * dropped, since the person meant something by it.
 */
export function readMilestone(form: FormData): Parsed<{ transactionId: string } & MilestoneInput> {
  const transactionId = field(form, 'transactionId');
  const kind = oneOf(MILESTONE_KINDS, field(form, 'kind'));
  const title = field(form, 'title').trim();
  const description = field(form, 'description').trim();
  const dueDate = field(form, 'dueDate');
  if (!transactionId || !kind || !title || !isIsoDate(dueDate)) return fail('missing_fields');
  if (title.length > 160 || description.length > 2000) return fail('too_long');
  const volume = field(form, 'targetVolume').trim();
  const amount = field(form, 'targetAmount').trim();
  if ((kind !== 'procurement' && volume) || (kind !== 'repayment' && amount))
    return fail('target_not_applicable');
  const base = { transactionId, kind, title, dueDate, ...(description ? { description } : {}) };
  if (kind === 'procurement') {
    const targetVolume = positiveVolume(volume);
    return targetVolume ? okay({ ...base, targetVolume }) : fail('invalid_target');
  }
  if (kind === 'repayment') {
    const targetAmount = positiveAmount(amount);
    return targetAmount ? okay({ ...base, targetAmount }) : fail('invalid_target');
  }
  return okay(base);
}

/**
 * A revision: the form shows the milestone's values and carries them as `was.*`; only what the
 * person changed is sent, with the reason the API records. A target is compared by value, so
 * "1,000" against a stored "1000" is no change.
 */
export function readMilestoneRevision(form: FormData): Parsed<MilestoneRevision> {
  const reason = field(form, 'reason').trim();
  if (!reason) return fail('reason_required');
  const out: MilestoneRevision = { reason };
  const title = field(form, 'title').trim();
  const dueDate = field(form, 'dueDate');
  if (!title || !isIsoDate(dueDate)) return fail('missing_fields');
  if (title.length > 160 || reason.length > 2000) return fail('too_long');
  if (title !== field(form, 'was.title')) out.title = title;
  if (dueDate !== field(form, 'was.dueDate')) out.dueDate = dueDate;
  const description = field(form, 'description').trim();
  if (description.length > 2000) return fail('too_long');
  if (description !== field(form, 'was.description')) out.description = description || null;
  const wasVolume = field(form, 'was.targetVolume');
  if (wasVolume) {
    const v = positiveVolume(field(form, 'targetVolume'));
    if (!v) return fail('invalid_target');
    if (v !== positiveVolume(wasVolume)) out.targetVolume = v;
  }
  const wasAmount = field(form, 'was.targetAmount');
  if (wasAmount) {
    const k = positiveAmount(field(form, 'targetAmount'));
    if (!k) return fail('invalid_target');
    if (BigInt(k) !== BigInt(wasAmount)) out.targetAmount = k;
  }
  return Object.keys(out).length === 1 ? fail('nothing_changed') : okay(out);
}

/** An activity confirmed: the published report it rests on, and an optional note. */
export function readConfirmation(form: FormData): Parsed<{ reportId: string; note?: string }> {
  const reportId = field(form, 'reportId');
  const note = field(form, 'note').trim();
  if (!reportId) return fail('missing_fields');
  if (note.length > 2000) return fail('too_long');
  return okay({ reportId, ...(note ? { note } : {}) });
}
