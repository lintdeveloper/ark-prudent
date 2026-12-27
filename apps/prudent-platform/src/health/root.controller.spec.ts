import { describe, expect, it } from 'vitest';
import { RootController, liveness } from './health.controller';

describe('the API base URL', () => {
  it('answers like /health/live: status ok, the service named, no dependency checked', () => {
    const body = new RootController().root();
    expect(body).toMatchObject({ status: 'ok', service: 'prudent-platform', checks: {} });
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
    expect(Object.keys(body).sort()).toEqual(Object.keys(liveness()).sort());
  });
});
