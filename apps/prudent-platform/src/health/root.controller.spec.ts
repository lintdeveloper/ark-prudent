import { describe, expect, it } from 'vitest';
import { RootController } from './health.controller';

describe('the API base URL', () => {
  it('names the service, its version and the time, and checks no dependency', () => {
    const data = new RootController().root();
    expect(data).toMatchObject({ service: 'prudent-platform' });
    expect(typeof data.version).toBe('string');
    expect(Number.isNaN(Date.parse(data.time))).toBe(false);
    expect(Object.keys(data).sort()).toEqual(['service', 'time', 'version']);
  });
});
