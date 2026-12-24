import { z } from 'zod';

export class EnvValidationError extends Error {
  override readonly name = 'EnvValidationError';
  constructor(readonly issues: readonly { key: string; message: string }[]) {
    super(
      `Invalid environment configuration:\n${issues.map((i) => `  - ${i.key}: ${i.message}`).join('\n')}`,
    );
  }
}

/**
 * Parse and validate configuration from an env-like record. The error names the KEY and the rule
 * that failed, and never the value: these records hold database passwords and signing secrets, and
 * a boot failure is printed to logs that outlive the secret's rotation.
 */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  throw new EnvValidationError(
    result.error.issues.map((issue) => {
      const key = issue.path.join('.') || '(root)';
      const missing = issue.path.length === 1 && source[String(issue.path[0])] === undefined;
      return { key, message: missing && issue.code !== 'custom' ? 'is required' : redact(issue) };
    }),
  );
}

function redact(issue: z.core.$ZodIssue): string {
  // Zod messages can embed the received value (e.g. invalid enum "Received 'postgres://...'").
  switch (issue.code) {
    case 'invalid_value':
      return `must be one of: ${issue.values.map(String).join(', ')}`;
    case 'invalid_format':
      return `must be a valid ${issue.format}`;
    case 'too_small':
    case 'too_big':
      return 'is out of range';
    case 'custom':
      return issue.message;
    default:
      return 'is invalid';
  }
}
