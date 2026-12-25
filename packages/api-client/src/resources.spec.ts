import { describe, expect, it, vi } from 'vitest';
import { createPrudentClient } from './client';
import { allPages, createPrudentApi } from './resources';

const ID = '018f4be0-0000-7000-8000-000000000001';
const ok = (data: unknown, meta?: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ status: true, message: 'OK', data, ...(meta ? { meta } : {}) }), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });

function api(reply: (url: string, init?: RequestInit) => Response) {
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
    reply(url instanceof Request ? url.url : url.toString(), init),
  );
  return {
    api: createPrudentApi(createPrudentClient({ baseUrl: 'http://api', fetch: fetchMock })),
    fetchMock,
  };
}

describe('createPrudentApi', () => {
  it('builds the query string, leaving out what was not given, and maps the page', async () => {
    const { api: a, fetchMock } = api(() => ok([], { perPage: 2, nextCursor: 'abc' }));
    const page = await a.alerts.list({ status: 'open', perPage: 2, cursor: 'x y' });
    expect(fetchMock.mock.calls[0]![0]).toBe('http://api/v1/alerts?status=open&perPage=2&cursor=x+y');
    expect(page).toEqual({ items: [], perPage: 2, nextCursor: 'abc' });
    await a.transactions.list();
    expect(fetchMock.mock.calls[1]![0]).toBe('http://api/v1/transactions');
  });

  it('escapes path segments, so an id can never change the route', async () => {
    const { api: a, fetchMock } = api(() => ok([], { perPage: 50, nextCursor: null }));
    await a.transactions.repayments.list('../audit');
    expect(fetchMock.mock.calls[0]![0]).toBe('http://api/v1/transactions/..%2Faudit/repayments');
  });

  it('sends JSON with its content type, and reports a replay', async () => {
    const repayment = {
      id: ID,
      transactionId: ID,
      kind: 'repayment',
      amount: '100',
      currency: 'NGN',
      receivedOn: '2026-12-20',
      reference: 'R1',
      createdAt: '2026-12-20T10:00:00.000Z',
      reverses: null,
      reversedBy: null,
      transaction: { id: ID, reference: 'TX', outstandingPrincipal: '900', currency: 'NGN' },
    };
    const { api: a, fetchMock } = api(() => ok(repayment, undefined, { 'idempotent-replayed': 'true' }));
    const body = { amount: '100', receivedOn: '2026-12-20', reference: 'R1' };
    const r = await a.transactions.repayments.record(ID, body);
    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(body);
    expect(r).toEqual({ data: repayment, replayed: true });
  });

  it('downloads evidence as bytes with its stored file name', async () => {
    const { api: a } = api(
      () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: {
            'content-type': 'image/jpeg',
            'content-disposition': "attachment; filename*=UTF-8''bay%201.jpg",
          },
        }),
    );
    const file = await a.reports.evidenceContent(ID, ID);
    expect(file).toEqual({
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/jpeg',
      fileName: 'bay 1.jpg',
    });
  });

  it('follows nextCursor to the end with allPages', async () => {
    const pages: Record<string, { items: number[]; next: string | null }> = {
      first: { items: [1, 2], next: 'b' },
      b: { items: [3], next: null },
    };
    const seen: (string | undefined)[] = [];
    const all: number[] = [];
    for await (const n of allPages(async (cursor) => {
      seen.push(cursor);
      const p = pages[cursor ?? 'first']!;
      return { items: p.items, perPage: 2, nextCursor: p.next };
    }))
      all.push(n);
    expect(all).toEqual([1, 2, 3]);
    expect(seen).toEqual([undefined, 'b']);
  });
});
