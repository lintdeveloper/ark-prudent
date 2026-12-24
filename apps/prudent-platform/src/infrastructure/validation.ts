import type { FieldError, FieldErrorCode } from '@ark-prudent/contracts';
import type { z } from 'zod';
import { ApiException } from './api-exception';

/**
 * Parse a request body or query against a contract schema. A failure is a 400 `validation_failed`
 * listing each field with a stable field code (ADR-024), so a form can show the message beside the
 * field without parsing English.
 */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const parsed = schema.safeParse(input ?? {});
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.flatMap(toFieldErrors);
  throw new ApiException('validation_failed', {
    message: fields.length === 1 ? '1 field needs attention.' : `${fields.length} fields need attention.`,
    fields,
  });
}

function toFieldErrors(issue: z.core.$ZodIssue): FieldError[] {
  const at = (path: PropertyKey[]) => path.map(String).join('.') || 'body';
  // An unknown key is reported once per key, at the key itself.
  if (issue.code === 'unrecognized_keys')
    return issue.keys.map((k) => ({
      field: at([...issue.path, k]),
      code: 'not_allowed',
      message: 'This field is not allowed.',
    }));
  const code = fieldCode(issue);
  return [
    {
      field: at(issue.path),
      code,
      message: code === 'required' ? 'This field is required.' : sentence(issue.message),
    },
  ];
}

function fieldCode(issue: z.core.$ZodIssue): FieldErrorCode {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined ? 'required' : 'invalid_type';
    case 'too_small':
      return issue.origin === 'string' ? 'too_short' : 'too_small';
    case 'too_big':
      return issue.origin === 'string' ? 'too_long' : 'too_big';
    case 'invalid_format':
      return 'invalid_format';
    case 'invalid_value':
      return 'invalid_value';
    case 'custom':
      return issue.params?.fieldCode === 'invalid_amount' ? 'invalid_amount' : 'invalid_value';
    default:
      return 'invalid_value';
  }
}

const sentence = (m: string) => {
  const s = m.charAt(0).toUpperCase() + m.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
};
