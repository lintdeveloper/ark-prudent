import { z } from 'zod';

/**
 * The HOST's environment. Required, with no default: an unset value must stop the process at boot,
 * never quietly become "development" (a default here is how a staging box ends up running
 * developer-only routes).
 */
export const APP_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];
export const AppEnvironmentSchema = z.enum(APP_ENVIRONMENTS);

/**
 * Developer-only behaviour is gated by an ALLOWLIST. `env !== 'production'` is the wrong test: it
 * also admits staging, and anything misspelt.
 */
export function isDeveloperEnvironment(env: AppEnvironment): boolean {
  return env === 'development' || env === 'test';
}
