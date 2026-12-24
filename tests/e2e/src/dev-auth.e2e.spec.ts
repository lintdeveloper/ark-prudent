import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ProblemDetailsSchema } from '@ark-prudent/contracts';
import { type Started, httpOk, startProcess, waitFor } from './processes';

const ENTRY = 'apps/prudent-platform/dist/main.js';
const DEV_PORT = 3196;
const PLAIN_PORT = 3197;
const DEV = `http://127.0.0.1:${DEV_PORT}`;
const PLAIN = `http://127.0.0.1:${PLAIN_PORT}`;
const TENANT = '0193f1a2-0000-7000-8000-0000000000e2';

const env = (over: Record<string, string | undefined>) => ({
  APP_ENV: 'test',
  LOG_LEVEL: 'warn',
  DATABASE_URL: process.env.DATABASE_URL,
  ...over,
});

async function mint(body: unknown): Promise<Response> {
  return fetch(`${DEV}/dev/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function me(base: string, token: string): Promise<Response> {
  return fetch(`${base}/v1/identity/me`, { headers: { authorization: `Bearer ${token}` } });
}

let dev: Started;
let plain: Started;
beforeAll(async () => {
  dev = startProcess(ENTRY, env({ PORT: String(DEV_PORT), DEV_AUTH_ENABLED: 'true' }));
  plain = startProcess(ENTRY, env({ PORT: String(PLAIN_PORT) }));
  await waitFor(httpOk(`${DEV}/health/live`), 'dev-auth instance');
  await waitFor(httpOk(`${PLAIN}/health/live`), 'plain instance');
});
afterAll(async () => {
  expect(await dev.stop()).toBe(0);
  expect(await plain.stop()).toBe(0);
});

describe('development token issuer (built artefact)', () => {
  it('mints a token the API then resolves to exactly the requested actor', async () => {
    const res = await mint({
      tenantId: TENANT,
      externalId: 'ada',
      actorKind: 'user',
      roles: ['investor'],
    });
    expect(res.status).toBe(200);
    const { accessToken, tokenType, expiresIn } = (await res.json()) as {
      accessToken: string;
      tokenType: string;
      expiresIn: number;
    };
    expect(tokenType).toBe('Bearer');
    expect(expiresIn).toBe(3600);

    const who = await me(DEV, accessToken);
    expect(who.status).toBe(200);
    // toEqual, not toMatchObject: the resolved actor carries exactly these fields and no others.
    expect(await who.json()).toEqual({
      kind: 'user',
      externalId: 'ada',
      tenantId: TENANT,
      roles: ['investor'],
    });
  });

  it('defaults to a Prudent admin in the fixed dev tenant when the body is empty', async () => {
    const { accessToken } = (await (await mint({})).json()) as { accessToken: string };
    expect(await (await me(DEV, accessToken)).json()).toMatchObject({
      kind: 'user',
      externalId: 'dev-user',
      roles: ['prudent_admin'],
    });
  });

  it('rejects a token whose payload was altered (tenant swapped)', async () => {
    const { accessToken } = (await (await mint({ tenantId: TENANT })).json()) as { accessToken: string };
    const [h, p, s] = accessToken.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as Record<string, unknown>;
    claims.tenant_id = '0193f1a2-0000-7000-8000-0000000000ff';
    const forged = `${h}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${s}`;
    expect((await me(DEV, forged)).status).toBe(401);
  });

  it('refuses an actor kind outside the vocabulary', async () => {
    const res = await mint({ actorKind: 'agent' });
    expect(res.status).toBe(400);
    expect(ProblemDetailsSchema.parse(await res.json()).code).toBe('validation_failed');
  });

  it('refuses an unknown role with a validation problem', async () => {
    const res = await mint({ roles: ['superuser'] });
    expect(res.status).toBe(400);
    expect(ProblemDetailsSchema.parse(await res.json()).code).toBe('validation_failed');
  });

  it('is absent, and its tokens are worthless, on an instance without DEV_AUTH_ENABLED', async () => {
    const route = await fetch(`${PLAIN}/dev/auth/token`, { method: 'POST' });
    expect(route.status).toBe(404);
    const { accessToken } = (await (await mint({})).json()) as { accessToken: string };
    expect((await me(PLAIN, accessToken)).status).toBe(401);
  });

  it('refuses to boot with DEV_AUTH_ENABLED in staging', async () => {
    const p = startProcess(
      ENTRY,
      env({
        PORT: '3198',
        APP_ENV: 'staging',
        DEV_AUTH_ENABLED: 'true',
        AUTH_ISSUER: 'https://id.example.com',
        AUTH_JWKS_URL: 'https://id.example.com/jwks',
      }),
    );
    expect(await p.exit).toBe(1);
    expect(p.output()).toContain('DEV_AUTH_ENABLED');
  });
});
