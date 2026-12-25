import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REPO_ROOT, type Started, httpOk, startProcess, waitFor } from './processes';

/**
 * Each portal is started from its STANDALONE output (the deployable artefact), alone, against a
 * running prudent-platform: proof that the portals are independently runnable and that
 * portal -> API communication works through the shared api-client.
 */
const API_PORT = 3192;
const PORTALS = [
  { name: 'prudent-admin-portal', title: 'Prudent Admin Portal', port: 3193 },
  { name: 'investor-portal', title: 'Investor Portal', port: 3194 },
  { name: 'investee-portal', title: 'Investee Portal', port: 3195 },
];

let api: Started;
beforeAll(async () => {
  api = startProcess('apps/prudent-platform/dist/main.js', {
    APP_ENV: 'test',
    PORT: String(API_PORT),
    LOG_LEVEL: 'warn',
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
    AUTH_SECRET: 'e2e-portal-secret-0123456789abcdefghijklmnopq',
  });
  await waitFor(httpOk(`http://127.0.0.1:${API_PORT}/health/live`), 'API');
});
afterAll(async () => {
  await api.stop();
});

describe.each(PORTALS)('$name (standalone build)', ({ name, title, port }) => {
  const entry = `apps/${name}/.next/standalone/apps/${name}/server.js`;
  let portal: Started;

  beforeAll(async () => {
    if (!existsSync(`${REPO_ROOT}/${entry}`)) throw new Error(`${entry} missing: run \`pnpm build\``);
    portal = startProcess(entry, {
      APP_ENV: 'test',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      PRUDENT_API_URL: `http://127.0.0.1:${API_PORT}`,
    });
    await waitFor(httpOk(`http://127.0.0.1:${port}/api/health`), name);
  });
  afterAll(async () => {
    await portal.stop();
  });

  it('serves its own liveness endpoint', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(await res.json()).toMatchObject({ status: 'ok', service: name });
  });

  it('renders its shell and reports the platform as operational via the API', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    const html = await res.text();
    expect(html).toContain(title);
    expect(html).toContain('Operational');
    expect(html).toContain('Database: <!-- -->up');
  });
});
