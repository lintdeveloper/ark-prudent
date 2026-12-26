import { z } from 'zod';

/**
 * Prudent Monitoring wire contracts (ADR-023, ADR-024).
 *
 * MONEY: every amount is an integer in the currency's smallest unit (kobo for NGN), sent as a
 * string of digits, with `currency` in the same object. Inside the system it is a bigint (Postgres
 * BIGINT, TypeScript bigint); JSON has no bigint type and its numbers are exact only to 2^53, so the
 * string is how a bigint travels. Field names carry no unit suffix.
 */
const AMOUNT_PATTERN = /^[0-9]{1,19}$/;
/** The largest value a PostgreSQL bigint column holds. */
const BIGINT_MAX = 9_223_372_036_854_775_807n;
const INVALID_AMOUNT = { params: { fieldCode: 'invalid_amount' } } as const;

/** A money amount on the wire: kobo, as a string of digits. JSON numbers are refused. */
export const MoneySchema = z
  .custom<string>((v) => typeof v === 'string' && AMOUNT_PATTERN.test(v), {
    message: 'must be a whole number of kobo, sent as a string of digits',
    ...INVALID_AMOUNT,
  })
  // A custom check has no JSON Schema of its own; this states the shape for OpenAPI and for
  // maxJsonBodyBytes, which sizes request bodies from the contract.
  .meta({ type: 'string', pattern: AMOUNT_PATTERN.source });
/** A money INPUT: a positive amount the database can store. */
export const PositiveMoneySchema = MoneySchema.refine((v) => BigInt(v) > 0n && BigInt(v) <= BIGINT_MAX, {
  message: 'must be greater than zero and at most 9223372036854775807 kobo',
  ...INVALID_AMOUNT,
});
export const DecimalSchema = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'a decimal with up to 3 places');
export const IsoDateSchema = z.iso.date();
export const TimestampSchema = z.string();
/** A quantity INPUT: a positive decimal with up to 3 places. */
export const PositiveDecimalSchema = DecimalSchema.refine((v) => Number(v) > 0, 'must be greater than zero');

/** A person, as every record names its actors. */
export const PersonRefSchema = z.object({ id: z.uuid(), name: z.string() });

/** A report revision, as transactions, alerts and milestones cite one. */
export const ReportRefSchema = z.object({ id: z.uuid(), reference: z.string(), revision: z.number().int() });
