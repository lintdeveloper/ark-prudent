/** Request header carrying the correlation id; echoed on every response and log line. */
export const CORRELATION_ID_HEADER = 'x-request-id';
/**
 * Request header naming one intended write (ADR-009), accepted by the money writes (`@Idempotent()`
 * routes). A retry with the same key and request replays the first result; the same key with
 * another request is refused `idempotency_key_reused`.
 */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
