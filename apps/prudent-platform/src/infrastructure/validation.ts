import { ProblemCode } from '@ark-prudent/contracts';
import type { z } from 'zod';
import { ProblemException } from './problem-details.filter';

/** Parse a request body against a contract schema; a failure is a 400 problem naming each field. */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown, title: string): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new ProblemException(
      400,
      ProblemCode.ValidationFailed,
      title,
      parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
    );
  }
  return parsed.data;
}
