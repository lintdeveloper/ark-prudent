/**
 * Fetch JSON with a timeout per attempt and a small number of retries with exponential backoff and
 * full jitter (AWS Builders' Library). Retries happen here only, never also in the caller.
 */
export type FetchLike = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface FetchOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  attempts?: number;
  baseDelayMs?: number;
  /** Injected for tests; defaults to a real sleep. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export class SourceUnavailableError extends Error {
  override readonly name = 'SourceUnavailableError';
}

export async function fetchJson(url: string, options: FetchOptions = {}): Promise<unknown> {
  const doFetch = options.fetch ?? globalThis.fetch;
  const attempts = options.attempts ?? 3;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;
  let last = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await doFetch(url, {
        signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
        headers: { Accept: 'application/json', 'User-Agent': 'ark-prudent-market-data/1.0' },
      });
      if (res.ok) return await res.json();
      last = `HTTP ${res.status}`;
      // A 4xx other than 429 will not get better by asking again.
      if (res.status < 500 && res.status !== 429) break;
    } catch (error) {
      last = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
    if (attempt < attempts) await sleep(Math.floor(random() * (options.baseDelayMs ?? 500) * 2 ** attempt));
  }
  throw new SourceUnavailableError(`${url} unavailable after ${attempts} attempt(s): ${last}`);
}
