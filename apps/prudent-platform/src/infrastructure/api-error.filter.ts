import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { type ApiError, ERROR_CATALOGUE, type ErrorCode } from '@ark-prudent/contracts';
import type { Request, Response } from 'express';
import { ApiException } from './api-exception';

/** Framework exceptions (unknown route, malformed JSON, a bare guard refusal) mapped to catalogue codes. */
const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
  400: 'validation_failed',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'too_many_requests',
};

/**
 * Every error leaves the API as `{ status: false, message, code, fields?, meta?, retryable?,
 * requestId }` (ADR-024). Unexpected errors are logged in full under the request id and answered
 * with a generic 500: internal messages, SQL and stack traces never reach the client.
 */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiError');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string | number }>();
    const res = http.getResponse<Response>();
    const { status, body } = toApiError(exception, req.id === undefined ? 'unknown' : String(req.id));
    if (status >= 500) this.logger.error({ err: exception, requestId: body.requestId }, 'unhandled error');
    const retryAfter = body.meta?.retryAfterSeconds;
    if (typeof retryAfter === 'number') res.setHeader('retry-after', String(retryAfter));
    res.status(status).json(body);
  }
}

export function toApiError(exception: unknown, requestId: string): { status: number; body: ApiError } {
  if (exception instanceof ApiException) {
    return {
      status: exception.status,
      body: {
        status: false,
        message: exception.message,
        code: exception.code,
        ...(exception.details.fields ? { fields: exception.details.fields } : {}),
        ...(exception.details.meta ? { meta: exception.details.meta } : {}),
        ...(exception.retryable ? { retryable: true as const } : {}),
        requestId,
      },
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const code = CODE_BY_STATUS[status];
    // A framework message (e.g. "Cannot GET /x", "Unexpected token in JSON") is replaced by the
    // catalogue's wording: it can echo request input and is not written for an end user.
    return {
      status,
      body: {
        status: false,
        message: code ? ERROR_CATALOGUE[code].message : 'The request could not be processed.',
        code: code ?? `http_${status}`,
        requestId,
      },
    };
  }
  const internal = ERROR_CATALOGUE.internal_error;
  return {
    status: 500,
    body: { status: false, message: internal.message, code: 'internal_error', retryable: true, requestId },
  };
}
