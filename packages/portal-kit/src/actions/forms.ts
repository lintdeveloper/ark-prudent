import { EVIDENCE_CONTENT_TYPES, EVIDENCE_MAX_BYTES } from '@ark-prudent/contracts';
import type {
  EvidenceKind,
  FindingCategory,
  FindingSeverity,
  FindingView,
  FormErrorCode,
  Kobo,
  AmendmentInput,
  MilestoneInput,
  MilestoneRevision,
  NewOrganizationInput,
  NewTransactionInput,
  OrganizationChange,
  RegistrationType,
  ReportContentInput,
  TransactionTerms,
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

// ── transactions ─────────────────────────────────────────────────────────────────────────────────

const TX_REFERENCE = /^[A-Z0-9][A-Z0-9-]{2,39}$/;

/** A shortfall threshold typed as a percentage ("12.5"), in basis points (1250): 0 to 100 %, two decimals. */
export function thresholdBps(input: string): number | undefined {
  const clean = input.replace(/[%\s]/g, '');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return undefined;
  const [whole, frac = ''] = clean.split('.');
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return bps <= 10_000 ? bps : undefined;
}

type TermsParsed = { ok: true; value: TransactionTerms } | { ok: false; error: FormErrorCode };

/** Every term as the form holds it. Money in naira becomes kobo; the volume is kept exact. */
function readTerms(form: FormData): TermsParsed {
  const commodity = field(form, 'commodity').trim();
  const unit = field(form, 'unit').trim();
  const startDate = field(form, 'startDate');
  const maturityDate = field(form, 'maturityDate');
  if (!commodity || !unit || !isIsoDate(startDate) || !isIsoDate(maturityDate)) return fail('missing_fields');
  if (commodity.length > 60 || unit.length > 20) return fail('too_long');
  const capitalDeployed = positiveAmount(field(form, 'capitalDeployed'));
  const procurementPrice = positiveAmount(field(form, 'procurementPrice'));
  const projectedSalePrice = positiveAmount(field(form, 'projectedSalePrice'));
  if (!capitalDeployed || !procurementPrice || !projectedSalePrice) return fail('invalid_amount');
  const expectedVolume = positiveVolume(field(form, 'expectedVolume'));
  if (!expectedVolume) return fail('invalid_volume');
  const deviationThresholdBps = thresholdBps(field(form, 'threshold'));
  if (deviationThresholdBps === undefined) return fail('invalid_threshold');
  if (maturityDate < startDate) return fail('maturity_before_start');
  return okay({
    commodity,
    unit,
    capitalDeployed,
    expectedVolume,
    procurementPrice,
    projectedSalePrice,
    startDate,
    maturityDate,
    deviationThresholdBps,
  });
}

/** A new transaction: its reference, both parties, the agreement that gives the investor access, and its terms. */
export function readNewTransaction(form: FormData): Parsed<NewTransactionInput> {
  const reference = field(form, 'reference').trim().toUpperCase();
  const investeeOrganizationId = field(form, 'investeeOrganizationId');
  const investorOrganizationId = field(form, 'investorOrganizationId');
  const agreementReference = field(form, 'agreementReference').trim();
  if (!reference || !investeeOrganizationId || !investorOrganizationId || !agreementReference)
    return fail('missing_fields');
  if (!TX_REFERENCE.test(reference)) return fail('invalid_reference');
  if (agreementReference.length > 80) return fail('too_long');
  const terms = readTerms(form);
  if (!terms.ok) return terms;
  return okay({
    reference,
    investeeOrganizationId,
    investorOrganizationId,
    agreementReference,
    ...terms.value,
  });
}

/**
 * A change of terms. The form shows the stored terms and carries them as `was.*`; only what the
 * person changed is sent. A correction needs its reason; an amendment needs the agreement's
 * reference and the date it takes effect (ADR-031). Money and volume are compared by value, so
 * "50,000,000" against a stored kobo amount is no change.
 */
export function readTermChange(form: FormData): Parsed<AmendmentInput> {
  const kind = field(form, 'kind');
  const reason = field(form, 'reason').trim();
  if (reason.length > 1000) return fail('too_long');
  const terms = readTerms(form);
  if (!terms.ok) return terms;
  const changes: Partial<TransactionTerms> = {};
  const next = terms.value;
  const was = (name: string) => field(form, `was.${name}`);
  if (next.commodity !== was('commodity')) changes.commodity = next.commodity;
  if (next.unit !== was('unit')) changes.unit = next.unit;
  for (const k of ['capitalDeployed', 'procurementPrice', 'projectedSalePrice'] as const)
    if (BigInt(next[k]) !== BigInt(was(k) || '0')) changes[k] = next[k];
  if (next.expectedVolume !== positiveVolume(was('expectedVolume')))
    changes.expectedVolume = next.expectedVolume;
  if (next.startDate !== was('startDate')) changes.startDate = next.startDate;
  if (next.maturityDate !== was('maturityDate')) changes.maturityDate = next.maturityDate;
  if (String(next.deviationThresholdBps) !== was('deviationThresholdBps'))
    changes.deviationThresholdBps = next.deviationThresholdBps;
  if (Object.keys(changes).length === 0) return fail('nothing_changed');
  if (kind === 'correction') return reason ? okay({ kind, reason, changes }) : fail('reason_required');
  if (kind === 'amendment') {
    const amendmentReference = field(form, 'amendmentReference').trim();
    const effectiveDate = field(form, 'effectiveDate');
    if (!amendmentReference || !isIsoDate(effectiveDate)) return fail('amendment_details_required');
    if (amendmentReference.length > 80) return fail('too_long');
    return okay({ kind, amendmentReference, effectiveDate, ...(reason ? { reason } : {}), changes });
  }
  return fail('missing_fields');
}

/** A reversal of a repayment recorded in error: its own reference and why (ADR-034). */
export function readReversal(
  form: FormData,
): Parsed<{ transactionId: string; repaymentId: string; reference: string; reason: string }> {
  const transactionId = field(form, 'transactionId');
  const repaymentId = field(form, 'repaymentId');
  const reference = field(form, 'reference').trim();
  const reason = field(form, 'reason').trim();
  if (!transactionId || !repaymentId || !reference) return fail('missing_fields');
  if (!reason) return fail('reason_required');
  if (reference.length > 80 || reason.length > 500) return fail('too_long');
  return okay({ transactionId, repaymentId, reference, reason });
}

// ── organisations, invitations, memberships ──────────────────────────────────────────────────────

const REGISTRATION_TYPES = ['RC', 'BN', 'IT', 'LLP', 'LP'] as const;
const PHONE = /^\+?[0-9][0-9 ()-]{6,28}$/;
const ROLES = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;

/** A commodity list typed as "Maize, sorghum" — trimmed, blanks dropped, at most 20 of 60 characters. */
export function readCommodities(input: string): string[] | undefined {
  const list = input
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  return list.length <= 20 && list.every((c) => c.length <= 60) ? list : undefined;
}

type ProfileFields = {
  name: string;
  tradingName: string;
  registrationType: RegistrationType | '';
  registrationNumber: string;
  taxId: string;
  address: string;
  contact: { name: string; email: string; phone: string };
  commodities: string[];
};

/** The profile fields as typed, checked for shape. The API decides what the CAC rules require. */
function readProfile(form: FormData): Parsed<ProfileFields> {
  const name = field(form, 'name').trim();
  if (!name) return fail('missing_fields');
  const registrationType = field(form, 'registrationType');
  if (registrationType && !oneOf(REGISTRATION_TYPES, registrationType)) return fail('registration_invalid');
  const email = field(form, 'email').trim();
  const phone = field(form, 'phone').trim();
  if (email && !EMAIL.test(email)) return fail('invalid_email');
  if (phone && !PHONE.test(phone)) return fail('invalid_phone');
  const commodities = readCommodities(field(form, 'commodities'));
  if (!commodities) return fail('too_long');
  const out: ProfileFields = {
    name,
    tradingName: field(form, 'tradingName').trim(),
    registrationType: registrationType as RegistrationType | '',
    registrationNumber: field(form, 'registrationNumber').trim(),
    taxId: field(form, 'taxId').trim(),
    address: field(form, 'address').trim(),
    contact: { name: field(form, 'contactName').trim(), email, phone },
    commodities,
  };
  if (
    name.length > 200 ||
    out.tradingName.length > 200 ||
    out.taxId.length > 40 ||
    out.address.length > 500 ||
    out.contact.name.length > 160 ||
    email.length > 254
  )
    return fail('too_long');
  return okay(out);
}

/** A new investor or investee; an empty field is not sent. A look-alike name needs `confirmDuplicate`. */
export function readNewOrganization(form: FormData): Parsed<NewOrganizationInput> {
  const type = oneOf(['investor', 'investee'] as const, field(form, 'type'));
  if (!type) return fail('missing_fields');
  const p = readProfile(form);
  if (!p.ok) return p;
  const v = p.value;
  const contact = Object.fromEntries(Object.entries(v.contact).filter(([, x]) => x)) as {
    name?: string;
    email?: string;
    phone?: string;
  };
  return okay({
    type,
    name: v.name,
    ...(v.tradingName ? { tradingName: v.tradingName } : {}),
    ...(v.registrationType ? { registrationType: v.registrationType } : {}),
    ...(v.registrationNumber ? { registrationNumber: v.registrationNumber } : {}),
    ...(v.taxId ? { taxId: v.taxId } : {}),
    ...(v.address ? { address: v.address } : {}),
    ...(Object.keys(contact).length ? { contact } : {}),
    ...(type === 'investee' && v.commodities.length ? { commodities: v.commodities } : {}),
    confirmDuplicate: field(form, 'confirmDuplicate') === 'yes',
  });
}

/**
 * A change to a profile, with its reason. The form carries the stored values as `was.*`; only what
 * changed is sent, and a field emptied is sent as `null`, which clears it (ADR-031).
 */
export function readOrganizationChange(form: FormData): Parsed<OrganizationChange> {
  const reason = field(form, 'reason').trim();
  if (!reason) return fail('reason_required');
  if (reason.length > 1000) return fail('too_long');
  const p = readProfile(form);
  if (!p.ok) return p;
  const v = p.value;
  const was = (k: string) => field(form, `was.${k}`);
  const out: OrganizationChange = { reason };
  if (v.name !== was('name')) out.name = v.name;
  for (const k of ['tradingName', 'taxId', 'address'] as const) if (v[k] !== was(k)) out[k] = v[k] || null;
  // A registration is a type and a number together, so a change to either sends both.
  if (v.registrationType !== was('registrationType') || v.registrationNumber !== was('registrationNumber')) {
    out.registrationType = v.registrationType || null;
    out.registrationNumber = v.registrationNumber || null;
  }
  const contact: NonNullable<OrganizationChange['contact']> = {};
  if (v.contact.name !== was('contactName')) contact.name = v.contact.name || null;
  if (v.contact.email !== was('email')) contact.email = v.contact.email || null;
  if (v.contact.phone !== was('phone')) contact.phone = v.contact.phone || null;
  if (Object.keys(contact).length) out.contact = contact;
  if (was('type') === 'investee' && v.commodities.join(', ') !== was('commodities'))
    out.commodities = v.commodities;
  return Object.keys(out).length === 1 ? fail('nothing_changed') : okay(out);
}

/** An invitation: who, to which organisation, as what. */
export function readInvitation(
  form: FormData,
): Parsed<{ email: string; name: string; organizationId: string; role: string }> {
  const email = field(form, 'email').trim();
  const name = field(form, 'name').trim();
  const organizationId = field(form, 'organizationId');
  const role = oneOf(ROLES, field(form, 'role'));
  if (!name || !organizationId || !role) return fail('missing_fields');
  if (!EMAIL.test(email)) return fail('invalid_email');
  if (name.length > 120) return fail('too_long');
  return okay({ email, name, organizationId, role });
}

/** A member's new role, with the reason the audit keeps (ADR-032). */
export function readRoleChange(
  form: FormData,
): Parsed<{ membershipId: string; role: string; reason: string }> {
  const membershipId = field(form, 'membershipId');
  const role = oneOf(ROLES, field(form, 'role'));
  const reason = field(form, 'reason').trim();
  if (!membershipId || !role) return fail('missing_fields');
  if (!reason) return fail('reason_required');
  if (reason.length > 1000) return fail('too_long');
  return okay({ membershipId, role, reason });
}
