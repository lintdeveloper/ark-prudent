import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { PROBLEM_CONTENT_TYPE, ProblemCode, type ProblemDetails } from '@ark-prudent/contracts';
import type { Request, Response } from 'express';

const CODE_BY_STATUS: Partial<Record<number, ProblemCode>> = {
  [HttpStatus.BAD_REQUEST]: ProblemCode.ValidationFailed,
  [HttpStatus.UNAUTHORIZED]: ProblemCode.Unauthenticated,
  [HttpStatus.FORBIDDEN]: ProblemCode.Forbidden,
  [HttpStatus.NOT_FOUND]: ProblemCode.NotFound,
};

/** An HTTP error that carries a stable problem code. Throw this from application code. */
export class ProblemException extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    title: string,
    detail?: string,
  ) {
    super({ title, detail }, status);
  }
}

/**
 * Every error leaves the API as RFC 9457 problem+json with a stable `code` and the request's
 * correlation id. Unexpected errors are logged in full and answered with a generic 500: internal
 * messages, SQL and stack traces never reach the client.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemDetails');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string }>();
    const res = http.getResponse<Response>();
    const problem = toProblem(exception, req.originalUrl, req.id === undefined ? undefined : String(req.id));
    if (problem.status >= 500)
      this.logger.error({ err: exception, correlationId: problem.correlationId }, 'unhandled error');
    res.status(problem.status).type(PROBLEM_CONTENT_TYPE).json(problem);
  }
}

export function toProblem(exception: unknown, instance: string, correlationId?: string): ProblemDetails {
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const body = exception.getResponse();
    const fromBody = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    const code =
      exception instanceof ProblemException ? exception.code : (CODE_BY_STATUS[status] ?? `http_${status}`);
    return {
      type: 'about:blank',
      title: typeof fromBody.title === 'string' ? fromBody.title : exception.message,
      status,
      code,
      ...(typeof fromBody.detail === 'string' ? { detail: fromBody.detail } : {}),
      instance,
      ...(correlationId ? { correlationId } : {}),
    };
  }
  return {
    type: 'about:blank',
    title: 'Internal Server Error',
    status: 500,
    code: ProblemCode.Internal,
    instance,
    ...(correlationId ? { correlationId } : {}),
  };
}
