import { ApiException } from './api-exception';
import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PageMeta } from '@ark-prudent/contracts';
import { type Observable, map } from 'rxjs';

const RESPONSE_MESSAGE = 'prudent:responseMessage';
const RAW_RESPONSE = 'prudent:rawResponse';

/** The `message` of a successful response, e.g. "Transaction created". Required on enveloped routes. */
export const ResponseMessage = (message: string) => SetMetadata(RESPONSE_MESSAGE, message);
/**
 * Opt OUT of the envelope. Only for infrastructure endpoints whose body is read by machines with
 * their own contract (health checks for the orchestrator).
 */
export const RawResponse = () => SetMetadata(RAW_RESPONSE, true);

/** A page of a list: becomes `data` (the items) and `meta` (paging). */
export class Page<T> {
  constructor(
    readonly data: T[],
    readonly meta: PageMeta,
  ) {}
}

/**
 * Cursor paging over an already-ordered list. The cursor is the last item's key. Used for lists
 * that are small and already read whole for their access check; a large list pages in SQL instead.
 */
export function paginate<T>(
  items: T[],
  key: (item: T) => string,
  query: { perPage: number; cursor?: string },
): Page<T> {
  let start = 0;
  if (query.cursor !== undefined) {
    const at = items.findIndex((i) => key(i) === query.cursor);
    // A cursor that names nothing in the list (stale, or from another filter) must not silently restart
    // at page 1: a client paging to the end would loop or see duplicates.
    if (at < 0)
      throw new ApiException('validation_failed', {
        fields: [
          { field: 'cursor', code: 'invalid_value', message: 'This cursor is not valid for this list.' },
        ],
      });
    start = at + 1;
  }
  const slice = items.slice(start, start + query.perPage);
  const more = start + query.perPage < items.length;
  return new Page(slice, {
    perPage: query.perPage,
    nextCursor: more && slice.length > 0 ? key(slice[slice.length - 1]!) : null,
  });
}

/**
 * Wraps every successful response in `{ status: true, message, data, meta? }` (ADR-024). A route
 * with no `@ResponseMessage` is a programming error and fails loudly rather than shipping an
 * unwrapped or message-less body.
 */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE, targets)) return next.handle();
    const message = this.reflector.getAllAndOverride<string>(RESPONSE_MESSAGE, targets);
    if (!message) throw new Error(`${ctx.getClass().name}.${ctx.getHandler().name} has no @ResponseMessage`);
    return next
      .handle()
      .pipe(
        map((result: unknown) =>
          result instanceof Page
            ? { status: true, message, data: result.data, meta: result.meta }
            : { status: true, message, data: result ?? null },
        ),
      );
  }
}
