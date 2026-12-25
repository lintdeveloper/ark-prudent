import {
  type ApiError,
  ApiErrorSchema,
  CORRELATION_ID_HEADER,
  HealthStatusSchema,
  type HealthStatus,
  IDEMPOTENT_REPLAYED_HEADER,
  type PageMeta,
  PageMetaSchema,
} from '@ark-prudent/contracts';
import { z } from 'zod';

export type PrudentClientOptions = {
  /** Base URL of prudent-platform, e.g. http://localhost:3100. Server-side config, not NEXT_PUBLIC. */
  baseUrl: string;
  /** Returns the caller's access token, if any. Called per request so tokens can rotate. */
  getAccessToken?: () => Promise<string | undefined> | string | undefined;
  fetch?: typeof fetch;
  /** Per-request deadline. A call that cannot be bounded is a call that can hang a page render. */
  timeoutMs?: number;
};

/** A non-2xx answer from prudent-platform, carrying its error envelope when the body was one (ADR-024). */
export class PrudentApiError extends Error {
  override readonly name = 'PrudentApiError';
  constructor(
    readonly status: number,
    readonly error: ApiError | undefined,
    readonly correlationId: string,
  ) {
    super(error ? `${status} ${error.code}: ${error.message}` : `HTTP ${status}`);
  }

  get code(): string | undefined {
    return this.error?.code;
  }
}

export type Enveloped<T> = { message: string; data: T; meta?: PageMeta; replayed: boolean };

/** The response did not match the contract: a deploy skew or a bug, never something to render. */
export class ContractViolationError extends Error {
  override readonly name = 'ContractViolationError';
}

export function createPrudentClient(options: PrudentClientOptions) {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');

  /**
   * One HTTP exchange: correlation id, bearer token and deadline set; a non-2xx answer thrown as a
   * PrudentApiError carrying the error envelope. The caller reads the body.
   */
  async function send(
    path: string,
    init: RequestInit & { correlationId?: string; accept?: string } = {},
  ): Promise<Response> {
    const correlationId = init.correlationId ?? globalThis.crypto.randomUUID();
    const headers = new Headers(init.headers);
    headers.set(CORRELATION_ID_HEADER, correlationId);
    headers.set('accept', init.accept ?? 'application/json');
    const token = await options.getAccessToken?.();
    if (token) headers.set('authorization', `Bearer ${token}`);

    const response = await doFetch(`${base}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(options.timeoutMs ?? 5000),
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      const error = ApiErrorSchema.safeParse(body);
      throw new PrudentApiError(response.status, error.success ? error.data : undefined, correlationId);
    }
    return response;
  }

  /** Low-level: the whole body, validated against `schema`. Health endpoints are not enveloped. */
  async function raw<S extends z.ZodType>(
    path: string,
    schema: S,
    init: RequestInit & { correlationId?: string } = {},
  ): Promise<{ body: z.infer<S>; headers: Headers }> {
    const response = await send(path, init);
    const body: unknown = await response.json().catch(() => undefined);
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ContractViolationError(`response from ${path} did not match its contract`);
    return { body: parsed.data, headers: response.headers };
  }

  /** An enveloped call: `data` validated against `dataSchema`, plus message, paging and replay flag. */
  async function call<S extends z.ZodType>(
    path: string,
    dataSchema: S,
    init: RequestInit & { correlationId?: string } = {},
  ): Promise<Enveloped<z.infer<S>>> {
    const envelope = z.object({
      status: z.literal(true),
      message: z.string(),
      data: dataSchema,
      meta: PageMetaSchema.optional(),
    });
    const result = await raw(path, envelope, init);
    const headers = result.headers;
    // Zod cannot carry a generic data schema through object inference; the parse above checked it.
    const body = result.body as { message: string; data: unknown; meta?: PageMeta };
    return {
      message: body.message,
      data: body.data as z.infer<S>,
      ...(body.meta ? { meta: body.meta } : {}),
      replayed: headers.get(IDEMPOTENT_REPLAYED_HEADER) === 'true',
    };
  }

  return {
    send,
    raw,
    call,
    /** Just the `data` of an enveloped call. */
    async request<S extends z.ZodType>(
      path: string,
      dataSchema: S,
      init: RequestInit & { correlationId?: string } = {},
    ) {
      return (await call(path, dataSchema, init)).data;
    },
    /**
     * Readiness of prudent-platform. A 503 still carries a HealthStatus body, so it is returned
     * rather than thrown: a portal wants to SHOW "degraded", not crash on it.
     */
    async health(): Promise<HealthStatus> {
      try {
        return (await raw('/health/ready', HealthStatusSchema)).body;
      } catch (e) {
        if (e instanceof PrudentApiError && e.status === 503) {
          return {
            status: 'unavailable',
            service: 'prudent-platform',
            version: 'unknown',
            time: new Date().toISOString(),
            checks: {},
          };
        }
        throw e;
      }
    },
  };
}

export type PrudentClient = ReturnType<typeof createPrudentClient>;
