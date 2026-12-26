/** Request header carrying the correlation id; echoed on every response and log line. */
export const CORRELATION_ID_HEADER = 'x-request-id';
/**
 * Request header naming one intended write (ADR-009), accepted by the money writes (`@Idempotent()`
 * routes). A retry with the same key and request replays the first result; the same key with
 * another request is refused `idempotency_key_reused`.
 */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/**
 * The largest JSON body a write route accepts unless it declares more (ARK-39, ADR-038). Every
 * request schema but the report's fits within it, every character `\u`-escaped and the body
 * pretty-printed (about 26 KB at most); `body-size.spec.ts` proves it, so a new or widened schema
 * that outgrows it fails a test.
 */
export const DEFAULT_BODY_LIMIT_BYTES = 32 * 1024;
/**
 * A monitoring report's body: a 5,000-character summary and up to 50 findings with 2,000-character
 * notes, about 840 KB at most, escaped. Its create and update routes declare this limit.
 */
export const REPORT_BODY_LIMIT_BYTES = 1024 * 1024;
