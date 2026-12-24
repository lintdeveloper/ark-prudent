/** Request header carrying the correlation id; echoed on every response and log line. */
export const CORRELATION_ID_HEADER = 'x-request-id';
/** Request header carrying a client-chosen idempotency key on mutating endpoints. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
export const PROBLEM_CONTENT_TYPE = 'application/problem+json';
