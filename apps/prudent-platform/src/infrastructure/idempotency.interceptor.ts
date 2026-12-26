import { createHash } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  type NestInterceptor,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ApiHeader } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  CanonicalJsonError,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  canonicalJson,
} from '@ark-prudent/contracts';
import { Observable, tap } from 'rxjs';
import { type PendingIdempotency, runWithIdempotency } from '../application/idempotency';
import type { RequestWithActor } from '../modules/identity/presentation/http/decorators/current-actor.decorator';
import { ApiException } from './api-exception';

/** 1 to 128 visible ASCII characters: a UUID, or any token the client generates once per request. */
const KEY = /^[\x21-\x7e]{1,128}$/;

/**
 * What makes two requests the same request: the verb, the concrete path (ids included, not the
 * route template), the query, who sends it and the body. A key reused with any of them different is
 * a conflict, never a replay of someone else's result.
 */
export function requestFingerprint(input: {
  method: string;
  path: string;
  query: unknown;
  actor: string;
  body: unknown;
}): string {
  let canonical: string;
  try {
    canonical = canonicalJson({
      method: input.method.toUpperCase(),
      path: input.path,
      query: { ...(input.query as object) },
      actor: input.actor,
      body: input.body ?? null,
    });
  } catch (e) {
    // A number JSON cannot carry exactly (an unsafe integer, 1e400) is the client's error, as it is
    // without a key: refused 400, never a "retryable" 500 that fails the same way on every retry.
    if (e instanceof CanonicalJsonError)
      throw new ApiException('validation_failed', {
        message: 'A number in this request cannot be represented exactly; send amounts as strings.',
      });
    throw e;
  }
  return createHash('sha256').update(canonical).digest('hex');
}

/** The key a request carries, undefined without one; a malformed key is refused, not ignored. */
export function readIdempotencyKey(raw: string | string[] | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !KEY.test(raw))
    throw new ApiException('validation_failed', {
      fields: [
        {
          field: 'Idempotency-Key',
          code: 'invalid_value',
          message: 'One Idempotency-Key header of 1 to 128 visible ASCII characters.',
        },
      ],
    });
  return raw;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = ctx.switchToHttp();
    const req = http.getRequest<Request & RequestWithActor>();
    const key = readIdempotencyKey(req.headers[IDEMPOTENCY_KEY_HEADER]);
    if (key === undefined || !req.actor) return next.handle();
    const res = http.getResponse<Response>();
    const pending: PendingIdempotency = {
      key,
      requestHash: requestFingerprint({
        method: req.method,
        path: req.path,
        query: req.query,
        actor: req.actor.externalId,
        body: req.body as unknown,
      }),
      status:
        this.reflector.get<number>(HTTP_CODE_METADATA, ctx.getHandler()) ??
        (req.method === 'POST' ? HttpStatus.CREATED : HttpStatus.OK),
      claimed: false,
      replayed: false,
    };
    // Subscribing inside the context runs the handler inside it, so the transaction it opens sees the key.
    return new Observable((subscriber) =>
      runWithIdempotency(pending, () =>
        next
          .handle()
          .pipe(
            tap(() => {
              if (pending.replayed) res.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
            }),
          )
          .subscribe(subscriber),
      ),
    );
  }
}

/**
 * A write a client may retry safely with an `Idempotency-Key` (ADR-009): the first request with a
 * key has its effect, and every later one with the same key and the same request gets the same
 * result without a second effect. Without the header the route behaves as before.
 */
export const Idempotent = () =>
  applyDecorators(
    UseInterceptors(IdempotencyInterceptor),
    ApiHeader({
      name: 'Idempotency-Key',
      required: false,
      description:
        'Optional. 1-128 visible ASCII characters, unique per intended write (a UUID is ideal). A retry with the same key and request replays the first result with `Idempotent-Replayed: true` and no second effect; the same key with a different request is refused `idempotency_key_reused`. A request that fails does not use up its key.',
    }),
  );
