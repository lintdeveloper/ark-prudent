import { ERROR_CATALOGUE, type ErrorCode, type FieldError } from '@ark-prudent/contracts';

/**
 * An application error with a stable `code` from the catalogue (ADR-024). Throw this from
 * application code; the filter turns it into `{ status: false, message, code, … }`. The HTTP status
 * comes from the catalogue, so a code always answers with the same status.
 */
export class ApiException extends Error {
  override readonly name = 'ApiException';
  readonly status: number;
  readonly retryable: boolean;

  constructor(
    readonly code: ErrorCode,
    readonly details: {
      /** Overrides the catalogue's default message. Must be safe to show to the caller. */
      message?: string;
      fields?: FieldError[];
      /** Machine-readable values the message mentions, so clients never parse English. */
      meta?: Record<string, unknown>;
    } = {},
  ) {
    const entry: { status: number; message: string; retryable?: true } = ERROR_CATALOGUE[code];
    super(details.message ?? entry.message);
    this.status = entry.status;
    this.retryable = entry.retryable === true;
  }
}

export const notFound = (what = 'Not found.') => new ApiException('not_found', { message: what });
