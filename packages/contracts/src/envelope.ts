import { z } from 'zod';

/**
 * Every response, success or failure, has the same top level (ADR-024, Paystack style):
 *
 *   success  { status: true,  message, data, meta? }
 *   failure  { status: false, message, code, fields?, meta?, retryable?, requestId }
 *
 * Clients branch on `code`, never on `message`: messages are for people and may be reworded.
 */

/** Cursor paging, carried in `meta` on every list. `nextCursor: null` means the last page. */
export const PageMetaSchema = z.object({
  perPage: z.number().int().positive(),
  nextCursor: z.string().nullable(),
});
export type PageMeta = z.infer<typeof PageMetaSchema>;

export const DEFAULT_PER_PAGE = 50;
export const MAX_PER_PAGE = 100;

/** `?perPage=&cursor=` on list endpoints. */
export const PageQuerySchema = z.object({
  perPage: z.coerce.number().int().min(1).max(MAX_PER_PAGE).default(DEFAULT_PER_PAGE),
  cursor: z.string().min(1).max(200).optional(),
});
export type PageQuery = z.infer<typeof PageQuerySchema>;

export function successSchema<T extends z.ZodType>(data: T) {
  return z.object({ status: z.literal(true), message: z.string(), data });
}

export function listSchema<T extends z.ZodType>(item: T) {
  return z.object({
    status: z.literal(true),
    message: z.string(),
    data: z.array(item),
    meta: PageMetaSchema,
  });
}

/** Why one field was refused. `field` is the path in the request body, dotted for nesting. */
export const FieldErrorSchema = z.object({
  field: z.string(),
  code: z.string(),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldErrorSchema>;

export const ApiErrorSchema = z.object({
  status: z.literal(false),
  message: z.string(),
  code: z.string(),
  fields: z.array(FieldErrorSchema).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
  retryable: z.literal(true).optional(),
  requestId: z.string(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** Header set (to "true") when an idempotent request was a replay of an earlier one. */
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';

/**
 * The catalogue of error codes: one place for each code's HTTP status, default message and whether
 * repeating the same request can succeed. Adding a code is additive; renaming one is a breaking
 * change for every client that branches on it.
 */
export const ERROR_CATALOGUE = {
  validation_failed: { status: 400, message: 'Some fields need attention.' },
  unauthenticated: { status: 401, message: 'Your session has ended. Please sign in again.' },
  invalid_credentials: { status: 401, message: 'Email or password is incorrect.' },
  forbidden: { status: 403, message: 'You are not allowed to do this.' },
  membership_required: {
    status: 403,
    message: 'Your account is not a member of any organization in this workspace.',
  },
  membership_inactive: {
    status: 403,
    message: "Your organization's access is not active. Contact Prudent.",
  },
  not_found: { status: 404, message: 'Not found.' },
  reference_taken: { status: 409, message: 'That reference is already used.' },
  idempotency_key_reused: {
    status: 409,
    message: 'That reference or Idempotency-Key was already used for a different request.',
  },
  idempotency_in_progress: {
    status: 409,
    message: 'This request is still being processed. Try again shortly.',
    retryable: true,
  },
  already_member: { status: 409, message: 'This person is already a member of this workspace.' },
  invitation_pending: { status: 409, message: 'This email already has a pending invitation.' },
  invitation_not_pending: { status: 409, message: 'This invitation is no longer pending.' },
  invitation_unavailable: {
    status: 410,
    message: 'This invitation can no longer be used. Ask Prudent to send a new one.',
  },
  reset_link_unavailable: {
    status: 410,
    message: 'This reset link can no longer be used. Request a new one.',
  },
  invalid_party: { status: 422, message: 'An organization given for this transaction is not valid.' },
  role_mismatch_type: { status: 422, message: "That role does not fit the organization's type." },
  repayment_exceeds_outstanding: {
    status: 422,
    message: 'The repayment is more than the principal still outstanding.',
  },
  report_not_editable: { status: 409, message: 'This report is no longer a draft, so it cannot be changed.' },
  report_not_submitted: { status: 409, message: 'This report has not been submitted for review.' },
  report_not_amendable: { status: 409, message: 'Only a published report can be amended.' },
  report_already_amended: { status: 409, message: 'This report already has an amendment.' },
  report_changed: {
    status: 409,
    message: 'This report changed since you read it. Read it again, then make your change.',
  },
  transaction_closed: { status: 409, message: 'This transaction is closed.' },
  repayment_already_reversed: { status: 409, message: 'This repayment has already been reversed.' },
  repayment_not_reversible: {
    status: 409,
    message: 'A reversal cannot itself be reversed. Record the repayment again instead.',
  },
  transaction_principal_outstanding: {
    status: 409,
    message: 'The transaction cannot close while principal is outstanding.',
  },
  transaction_open_work: {
    status: 409,
    message:
      'The transaction cannot close with an open milestone, an unfinished report or an open recommendation.',
  },
  alert_not_open: { status: 409, message: 'Only an open alert can be acknowledged.' },
  alert_already_resolved: { status: 409, message: 'This alert is already resolved.' },
  recommendation_not_open: { status: 409, message: 'This recommendation is already closed.' },
  recommendation_already_answered: { status: 409, message: 'The investee has already responded.' },
  milestone_not_open: { status: 409, message: 'This milestone is already achieved or cancelled.' },
  milestone_met: {
    status: 409,
    message:
      'This milestone is met by its verified figures, so it cannot be cancelled. Revise it if its target or date was set wrong.',
  },
  milestone_met_by_data: {
    status: 409,
    message: 'Volume and repayment milestones are met by verified figures, not marked by hand.',
  },
  milestone_target_not_applicable: {
    status: 422,
    message: 'That target does not apply to this kind of milestone.',
  },
  organization_possible_duplicate: {
    status: 409,
    message:
      'An organization with a very similar name already exists. Check it, then confirm to create this one anyway.',
  },
  registration_taken: {
    status: 409,
    message: 'An organization with this registration is already recorded.',
  },
  membership_ended: { status: 409, message: 'This membership has ended and cannot change.' },
  membership_status_unchanged: { status: 409, message: 'The membership already has that status or role.' },
  membership_self_change: {
    status: 409,
    message: 'You cannot change your own membership. Ask another administrator.',
  },
  membership_last_admin: {
    status: 409,
    message: 'This is the last active Prudent administrator. Make someone else an administrator first.',
  },
  organization_archived: { status: 409, message: 'This organization is archived, so it cannot be changed.' },
  organization_status_unchanged: { status: 409, message: 'The organization already has that status.' },
  organization_has_outstanding_principal: {
    status: 409,
    message: 'This organization is party to a transaction with principal still outstanding.',
  },
  transaction_term_locked: {
    status: 409,
    message: 'The commodity, unit and start date are fixed once a report or repayment exists.',
  },
  transaction_transfer_not_supported: {
    status: 422,
    message: 'Moving a transaction to another investor is a transfer, which is not supported yet.',
  },
  maker_checker_required: {
    status: 403,
    message: 'A report must be published by someone who did not prepare it.',
  },
  payload_too_large: { status: 413, message: 'The upload is too large. Files must be 10 MB or smaller.' },
  unsupported_media_type: {
    status: 415,
    message: 'That file type is not accepted. Upload a PDF, JPEG, PNG or WebP file.',
  },
  too_many_requests: { status: 429, message: 'Too many attempts. Try again shortly.', retryable: true },
  internal_error: {
    status: 500,
    message: 'Something went wrong. Please try again, and quote the request ID if it continues.',
    retryable: true,
  },
} as const satisfies Record<string, { status: number; message: string; retryable?: true }>;

export type ErrorCode = keyof typeof ERROR_CATALOGUE;
export const ERROR_CODES = Object.keys(ERROR_CATALOGUE) as ErrorCode[];

/** Field-level codes in `fields[].code`. */
export const FIELD_ERROR_CODES = [
  'required',
  'not_allowed',
  'invalid_type',
  'invalid_format',
  'invalid_amount',
  'invalid_value',
  'too_small',
  'too_big',
  'too_short',
  'too_long',
] as const;
export type FieldErrorCode = (typeof FIELD_ERROR_CODES)[number];
