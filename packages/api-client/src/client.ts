import {
  CORRELATION_ID_HEADER,
  HealthStatusSchema,
  type HealthStatus,
  ProblemDetailsSchema,
  type ProblemDetails,
} from '@ark-prudent/contracts';
import type { z } from 'zod';

export type PrudentClientOptions = {
  /** Base URL of prudent-platform, e.g. http://localhost:3100. Server-side config, not NEXT_PUBLIC. */
  baseUrl: string;
  /** Returns the caller's access token, if any. Called per request so tokens can rotate. */
  getAccessToken?: () => Promise<string | undefined> | string | undefined;
  fetch?: typeof fetch;
  /** Per-request deadline. A call that cannot be bounded is a call that can hang a page render. */
  timeoutMs?: number;
};

/** A non-2xx answer from prudent-platform, carrying its RFC 9457 problem when the body was one. */
export class PrudentApiError extends Error {
  override readonly name = 'PrudentApiError';
  constructor(
    readonly status: number,
    readonly problem: ProblemDetails | undefined,
    readonly correlationId: string,
  ) {
    super(problem ? `${status} ${problem.code}: ${problem.title}` : `HTTP ${status}`);
  }
}

/** The response did not match the contract: a deploy skew or a bug, never something to render. */
export class ContractViolationError extends Error {
  override readonly name = 'ContractViolationError';
}

export function createPrudentClient(options: PrudentClientOptions) {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');

  async function request<S extends z.ZodType>(
    path: string,
    schema: S,
    init: RequestInit & { correlationId?: string } = {},
  ): Promise<z.infer<S>> {
    const correlationId = init.correlationId ?? globalThis.crypto.randomUUID();
    const headers = new Headers(init.headers);
    headers.set(CORRELATION_ID_HEADER, correlationId);
    headers.set('accept', 'application/json, application/problem+json');
    const token = await options.getAccessToken?.();
    if (token) headers.set('authorization', `Bearer ${token}`);

    const response = await doFetch(`${base}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(options.timeoutMs ?? 5000),
    });
    const body: unknown = await response.json().catch(() => undefined);

    if (!response.ok) {
      const problem = ProblemDetailsSchema.safeParse(body);
      throw new PrudentApiError(response.status, problem.success ? problem.data : undefined, correlationId);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ContractViolationError(`response from ${path} did not match its contract`);
    return parsed.data;
  }

  return {
    request,
    /**
     * Readiness of prudent-platform. A 503 still carries a HealthStatus body, so it is returned
     * rather than thrown: a portal wants to SHOW "degraded", not crash on it.
     */
    async health(): Promise<HealthStatus> {
      try {
        return await request('/health/ready', HealthStatusSchema);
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
