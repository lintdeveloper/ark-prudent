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
} as const;
export type ProblemCode = (typeof ProblemCode)[keyof typeof ProblemCode];
