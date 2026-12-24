import { z } from 'zod';

/** A TCP port from an env var. */
export const portField = z.coerce.number().int().min(1).max(65535);

/** A PostgreSQL connection URL. */
export const postgresUrlField = z
  .string()
  .regex(/^postgres(ql)?:\/\/[^\s]+$/, 'postgres URL')
  .describe('postgresql://user:password@host:port/database');

/** An absolute http(s) URL. */
export const httpUrlField = z.url({ protocol: /^https?$/ });

export const logLevelField = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']);

/** Boolean env flag: only the literal strings "true"/"false" are accepted (no "1", "yes", ""). */
export const booleanFlagField = z.enum(['true', 'false']).transform((v) => v === 'true');

/**
 * Client-chosen idempotency key: 8-128 visible ASCII characters. Bounded at the edge because it is
 * stored in an indexed column; an unbounded header would otherwise abort the transaction at insert.
 */
export const IdempotencyKeySchema = z.string().regex(/^[\x21-\x7e]{8,128}$/, 'idempotency key');
