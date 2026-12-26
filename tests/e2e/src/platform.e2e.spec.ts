import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiErrorSchema, HealthStatusSchema } from '@ark-prudent/contracts';
import { type Started, httpOk, startProcess, waitFor } from './processes';

const PORT = 3190;
const BASE = `http://127.0.0.1:${PORT}`;
const ENTRY = 'apps/prudent-platform/dist/main.js';
const env = (over: Record<string, string | undefined> = {}) => ({
  APP_ENV: 'test',
  PORT: String(PORT),
  LOG_LEVEL: 'warn',
  DATABASE_URL: process.env.DATABASE_URL,
  AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
  OPENAPI_ENABLED: 'true',
  AUTH_SECRET: 'e2e-platform-secret-0123456789abcdefghijklmno',
  ...over,
});

let api: Started;
beforeAll(async () => {
  api = startProcess(ENTRY, env());
  await waitFor(httpOk(`${BASE}/health/live`), 'prudent-platform to listen');
});
afterAll(async () => {
  expect(await api.stop()).toBe(0); // graceful shutdown on SIGTERM exits cleanly
});

describe('prudent-platform (built artefact, real database)', () => {
  it('liveness answers with a contract-valid body', async () => {
    const res = await fetch(`${BASE}/health/live`);
    expect(res.status).toBe(200);
    expect(HealthStatusSchema.parse(await res.json())).toMatchObject({
      status: 'ok',
      service: 'prudent-platform',
    });
  });

  it('readiness checks both PostgreSQL connections: the API role and the authentication role', async () => {
    const res = await fetch(`${BASE}/health/ready`);
    expect(res.status).toBe(200);
    const { checks } = HealthStatusSchema.parse(await res.json());
    expect(checks.database).toMatchObject({ status: 'up' });
    expect(checks.authDatabase).toMatchObject({ status: 'up' });
  });

  it('echoes a safe correlation id and replaces an unsafe one', async () => {
    const kept = await fetch(`${BASE}/health/live`, { headers: { 'x-request-id': 'e2e-corr-0001' } });
    expect(kept.headers.get('x-request-id')).toBe('e2e-corr-0001');
    const replaced = await fetch(`${BASE}/health/live`, {
      headers: { 'x-request-id': 'bad id with spaces' },
    });
    expect(replaced.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuses an unauthenticated call with the error envelope, carrying the request id', async () => {
    const res = await fetch(`${BASE}/v1/me`, { headers: { 'x-request-id': 'e2e-401' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(ApiErrorSchema.parse(await res.json())).toEqual({
      status: false,
      message: 'Your session has ended. Please sign in again.',
      code: 'unauthenticated',
      requestId: 'e2e-401',
    });
  });

  it('refuses a forged bearer token', async () => {
    const res = await fetch(`${BASE}/v1/me`, {
      headers: { authorization: 'Bearer eyJhbGciOiJub25lIn0.e30.' },
    });
    expect(res.status).toBe(401);
  });

  it('answers unknown routes with not_found, without echoing the path', async () => {
    const res = await fetch(`${BASE}/v1/does-not-exist`);
    expect(res.status).toBe(404);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.code).toBe('not_found');
    expect(JSON.stringify(body)).not.toContain('does-not-exist');
  });

  it('answers malformed JSON with validation_failed, not a parser message', async () => {
    const res = await fetch(`${BASE}/v1/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"email": ',
    });
    expect(res.status).toBe(400);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.code).toBe('validation_failed');
    expect(body.message).not.toMatch(/JSON|token/i);
  });

  it('serves the OpenAPI document when enabled', async () => {
    const res = await fetch(`${BASE}/docs/openapi.json`);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { paths: Record<string, unknown> };
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/health/live',
        '/health/ready',
        '/v1/me',
        '/v1/auth/sign-in',
        '/v1/auth/password-reset',
        '/v1/invitations',
        '/v1/invitations/accept',
      ]),
    );
  });

  it('does not advertise the framework', async () => {
    const res = await fetch(`${BASE}/health/live`);
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('sends no-store, nosniff and no-framing on every response, errors included (S1/session-20)', async () => {
    for (const path of ['/health/live', '/v1/no-such-route']) {
      const res = await fetch(`${BASE}${path}`);
      expect(res.headers.get('cache-control'), path).toBe('no-store');
      expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(res.headers.get('x-frame-options'), path).toBe('DENY');
      expect(res.headers.get('content-security-policy'), path).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(res.headers.get('referrer-policy'), path).toBe('no-referrer');
    }
  });
});

describe('prudent-platform failure modes', () => {
  it('reports NOT ready (503) but still live when the database is unreachable', async () => {
    const port = PORT + 1;
    const p = startProcess(
      ENTRY,
      env({ PORT: String(port), DATABASE_URL: 'postgresql://x:y@127.0.0.1:1/none' }),
    );
    try {
      await waitFor(httpOk(`http://127.0.0.1:${port}/health/live`), 'second instance');
      const ready = await fetch(`http://127.0.0.1:${port}/health/ready`);
      expect(ready.status).toBe(503);
      expect(HealthStatusSchema.parse(await ready.json())).toMatchObject({
        status: 'unavailable',
        checks: { database: { status: 'down' } },
      });
    } finally {
      await p.stop();
    }
  });

  it('reports NOT ready when only the authentication connection is down (ADR-036)', async () => {
    const port = 3216;
    const p = startProcess(
      ENTRY,
      env({ PORT: String(port), AUTH_DATABASE_URL: 'postgresql://prudent_auth:y@127.0.0.1:1/none' }),
    );
    try {
      await waitFor(httpOk(`http://127.0.0.1:${port}/health/live`), 'third instance');
      const ready = await fetch(`http://127.0.0.1:${port}/health/ready`);
      expect(ready.status).toBe(503);
      expect(HealthStatusSchema.parse(await ready.json())).toMatchObject({
        status: 'unavailable',
        checks: { database: { status: 'up' }, authDatabase: { status: 'down', reason: 'unreachable' } },
      });
    } finally {
      await p.stop();
    }
  });

  it('refuses to boot without APP_ENV, naming the key and not leaking values', async () => {
    const p = startProcess(
      ENTRY,
      env({ APP_ENV: undefined, DATABASE_URL: 'postgresql://u:TOPSECRET@127.0.0.1:1/db' }),
    );
    expect(await p.exit).toBe(1);
    expect(p.output()).toContain('APP_ENV: is required');
    expect(p.output()).not.toContain('TOPSECRET');
  });

  it('refuses to boot without a session secret', async () => {
    const p = startProcess(ENTRY, env({ AUTH_SECRET: undefined }));
    expect(await p.exit).toBe(1);
    expect(p.output()).toContain('AUTH_SECRET');
  });

  it('refuses to boot in production with plain-http portal links or no portal keys', async () => {
    const p = startProcess(ENTRY, env({ APP_ENV: 'production', OPENAPI_ENABLED: 'false' }));
    expect(await p.exit).toBe(1);
    expect(p.output()).toContain('PORTAL_URL_ADMIN');
    expect(p.output()).toContain('PORTAL_KEYS');
    // The suite's placeholder-like secret is refused in production too, named but never echoed.
    expect(p.output()).toContain('AUTH_SECRET');
    expect(p.output()).not.toContain('e2e-platform-secret-0123456789abcdefghijklmno');
  });
});
