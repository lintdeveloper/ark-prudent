import { describe, expect, it } from 'vitest';
import { loadPlatformConfig } from './config';

const base = { APP_ENV: 'development', PORT: '3100', DATABASE_URL: 'postgresql://a:b@localhost:5434/x' };

describe('loadPlatformConfig', () => {
  it('loads a minimal development config with safe defaults', () => {
    expect(loadPlatformConfig(base)).toMatchObject({ PORT: 3100, OPENAPI_ENABLED: false, CORS_ORIGINS: [] });
  });

  it('refuses production without an identity provider', () => {
    expect(() => loadPlatformConfig({ ...base, APP_ENV: 'production' })).toThrow(/AUTH_ISSUER/);
  });

  it('refuses OpenAPI in production', () => {
    expect(() =>
      loadPlatformConfig({
        ...base,
        APP_ENV: 'production',
        OPENAPI_ENABLED: 'true',
        AUTH_ISSUER: 'https://id.example.com',
        AUTH_JWKS_URL: 'https://id.example.com/jwks',
      }),
    ).toThrow(/OPENAPI_ENABLED/);
  });

  it('refuses half-configured authentication', () => {
    expect(() => loadPlatformConfig({ ...base, AUTH_ISSUER: 'https://id.example.com' })).toThrow(
      /AUTH_JWKS_URL/,
    );
  });
});
