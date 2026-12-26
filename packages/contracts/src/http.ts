/** Request header carrying the correlation id; echoed on every response and log line. */
export const CORRELATION_ID_HEADER = 'x-request-id';
/**
 * Request header naming one intended write (ADR-009), accepted by the money writes (`@Idempotent()`
 * routes). A retry with the same key and request replays the first result; the same key with
 * another request is refused `idempotency_key_reused`.
 */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/**
 * The largest JSON body a write route accepts unless it declares more (ARK-39). Every request
 * schema fits within it, with each text field full of 3-byte characters, except the report's;
 * `body-size.spec.ts` proves it, so a new or widened schema that outgrows it fails a test.
 */
export const DEFAULT_BODY_LIMIT_BYTES = 16 * 1024;
/**
 * A monitoring report's body: a 5,000-character summary and up to 50 findings with 2,000-character
 * notes, about 400 KB at most. Its create and update routes declare this limit.
 */
export const REPORT_BODY_LIMIT_BYTES = 512 * 1024;
