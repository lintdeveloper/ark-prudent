import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DEFAULT_BODY_LIMIT_BYTES } from '@ark-prudent/contracts';
import { json } from 'body-parser';
import type { Request, RequestHandler, Response } from 'express';
import { type Observable, from, switchMap } from 'rxjs';
import { ApiException } from './api-exception';

const BODY_LIMIT = 'prudent:body-limit';
const MULTIPART = 'prudent:multipart-body';
const JSON_TYPES = ['application/json', 'application/*+json'];

/**
 * The most bytes this route's JSON body may have, when it needs more than the default
 * (`DEFAULT_BODY_LIMIT_BYTES`). The figure must cover the largest body its request schema accepts:
 * `body-size.spec.ts` in the contracts proves it does.
 */
export const BodyLimit = (bytes: number) => SetMetadata(BODY_LIMIT, bytes);

/** This route takes multipart (a file upload); its interceptor reads the stream and sets its own limits. */
export const MultipartBody = () => SetMetadata(MULTIPART, true);

/**
 * Reads each request's body with its own route's limit (ARK-39), instead of one global parser.
 *
 * It runs as the first global interceptor: after the guards, so an unauthenticated caller is
 * refused before a byte of its body is read; before the method interceptors and parameter pipes,
 * which see the parsed body. A JSON route takes JSON only (415 otherwise); multipart is accepted on
 * `@MultipartBody()` routes, and left for their upload interceptor to read.
 */
@Injectable()
export class RequestBodyInterceptor implements NestInterceptor {
  private readonly parsers = new Map<number, RequestHandler>();

  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const http = ctx.switchToHttp();
    const req = http.getRequest<Request>();
    if (!hasBody(req)) return next.handle();
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (req.is('multipart/*')) {
      if (this.reflector.getAllAndOverride<boolean>(MULTIPART, targets)) return next.handle();
      throw new ApiException('unsupported_media_type', { message: 'This route takes a JSON body.' });
    }
    if (!req.is(JSON_TYPES))
      throw new ApiException('unsupported_media_type', { message: 'This route takes a JSON body.' });
    const limit = this.reflector.getAllAndOverride<number>(BODY_LIMIT, targets) ?? DEFAULT_BODY_LIMIT_BYTES;
    return from(this.parse(req, http.getResponse<Response>(), limit)).pipe(switchMap(() => next.handle()));
  }

  private parse(req: Request, res: Response, limit: number): Promise<void> {
    let parser = this.parsers.get(limit);
    if (!parser) {
      parser = json({ limit, type: JSON_TYPES });
      this.parsers.set(limit, parser);
    }
    return new Promise((resolve, reject) =>
      parser(req, res, (err?: unknown) => (err ? reject(toApiError(err, limit)) : resolve())),
    );
  }
}

/** A request carries a body when it declares one, by length or by chunked transfer. */
function hasBody(req: Request): boolean {
  const length = req.headers['content-length'];
  return req.headers['transfer-encoding'] !== undefined || (length !== undefined && length !== '0');
}

/** body-parser's errors, as catalogue errors: its own messages can echo the request. */
function toApiError(err: unknown, limit: number): Error {
  switch ((err as { type?: string }).type) {
    case 'entity.too.large':
      return new ApiException('payload_too_large', {
        message: `This request body is larger than ${Math.round(limit / 1024)} KB, the most this route accepts.`,
        meta: { limitBytes: limit },
      });
    case 'charset.unsupported':
    case 'encoding.unsupported':
      return new ApiException('unsupported_media_type', { message: 'Send the body as UTF-8 JSON.' });
    case 'entity.parse.failed':
    case 'entity.verify.failed':
    case 'request.aborted':
    case 'request.size.invalid':
    case 'stream.encoding.set':
      return new ApiException('validation_failed');
    default:
      return err instanceof Error ? err : new Error(String(err));
  }
}
