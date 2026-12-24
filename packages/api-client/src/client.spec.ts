import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ContractViolationError, PrudentApiError, createPrudentClient } from './client';

const json = (status: number, body: unknown, type = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });

describe('createPrudentClient', () => {
  it('sends a correlation id and bearer token, and validates the response', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      json(200, { status: true, message: 'Found', data: { id: 'a' } }),
    );
    const client = createPrudentClient({
      baseUrl: 'http://api/',
      fetch: fetchMock,
      getAccessToken: () => 'tok',
    });

    await expect(
      client.request('/x', z.object({ id: z.string() }), { correlationId: 'corr-1' }),
    ).resolves.toEqual({ id: 'a' });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://api/x');
    const headers = new Headers(init?.headers);
    expect(headers.get('x-request-id')).toBe('corr-1');
    expect(headers.get('authorization')).toBe('Bearer tok');
  });

  it('surfaces the error envelope on an error status', async () => {
    const client = createPrudentClient({
      baseUrl: 'http://api',
      fetch: async () =>
        json(403, {
          status: false,
          message: 'You are not allowed to do this.',
          code: 'forbidden',
          requestId: 'r1',
        }),
    });
    const error = await client.request('/x', z.object({})).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PrudentApiError);
    expect(error).toMatchObject({ status: 403, code: 'forbidden', error: { requestId: 'r1' } });
  });

  it('returns paging and the replay flag alongside the data', async () => {
    const client = createPrudentClient({
      baseUrl: 'http://api',
      fetch: async () =>
        new Response(
          JSON.stringify({
            status: true,
            message: 'Listed',
            data: [{ id: 'a' }],
            meta: { perPage: 1, nextCursor: 'a' },
          }),
          { status: 200, headers: { 'content-type': 'application/json', 'idempotent-replayed': 'true' } },
        ),
    });
    await expect(client.call('/x', z.array(z.object({ id: z.string() })))).resolves.toEqual({
      message: 'Listed',
      data: [{ id: 'a' }],
      meta: { perPage: 1, nextCursor: 'a' },
      replayed: true,
    });
  });

  it('refuses a 2xx body that breaks the contract instead of passing it on', async () => {
    const client = createPrudentClient({
      baseUrl: 'http://api',
      fetch: async () => json(200, { status: true, message: 'x', data: { id: 7 } }),
    });
    await expect(client.request('/x', z.object({ id: z.string() }))).rejects.toBeInstanceOf(
      ContractViolationError,
    );
  });

  it('reports an unavailable platform as a status, not an exception', async () => {
    const client = createPrudentClient({
      baseUrl: 'http://api',
      fetch: async () => json(503, { status: 'unavailable' }),
    });
    await expect(client.health()).resolves.toMatchObject({ status: 'unavailable' });
  });
});
