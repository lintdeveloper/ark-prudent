import { z } from 'zod';

/**
 * RFC 9457 problem details. `code` is the stable, machine-readable identifier clients branch on;
 * `title` and `detail` are for humans and may change wording.
 */
export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  code: z.string(),
  detail: z.string().optional(),
  instance: z.string().optional(),
  correlationId: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;

/** Stable error codes. Adding one is additive; renaming one is a breaking change. */
export const ProblemCode = {
  ValidationFailed: 'validation_failed',
  NotFound: 'not_found',
  Unauthenticated: 'unauthenticated',
  Forbidden: 'forbidden',
  IdempotencyConflict: 'idempotency_key_reused',
  IdempotencyInProgress: 'idempotency_in_progress',
  Internal: 'internal_error',
  /** The caller has no membership in any organization in this tenant. */
  MembershipRequired: 'membership_required',
  /** The membership, user or organization is suspended, ended or outside its effective dates. */
  MembershipInactive: 'membership_inactive',
  /** The token's roles do not include the role the membership grants. */
  RoleMismatch: 'role_mismatch',
  /** An organization given for a transaction is missing or of the wrong kind. */
  InvalidParty: 'invalid_party',
  /** A unique business reference (transaction or repayment) is already used for different data. */
  ReferenceTaken: 'reference_taken',
  /** A repayment would take outstanding principal below zero. */
  RepaymentExceedsOutstanding: 'repayment_exceeds_outstanding',
} as const;
export type ProblemCode = (typeof ProblemCode)[keyof typeof ProblemCode];
