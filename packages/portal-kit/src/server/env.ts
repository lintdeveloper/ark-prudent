import 'server-only';
import {
  AppEnvironmentSchema,
  httpUrlField,
  isDeveloperEnvironment,
  parseEnv,
} from '@ark-prudent/validation';
import { z } from 'zod';

const PortalEnvSchema = z
  .object({
    APP_ENV: AppEnvironmentSchema,
    PRUDENT_API_URL: httpUrlField,
    /**
     * Seals this portal's session cookie: its own value per portal, at least 32 characters. Optional
     * only in development and test, where a fixed value keeps local sign-in working across restarts.
     */
    PORTAL_SESSION_SECRET: z.string().min(32).optional(),
    /** One of the API's PORTAL_KEYS, so the API rate-limits each end user rather than this server. */
    PORTAL_KEY: z.string().min(32).optional(),
  })
  .superRefine((env, ctx) => {
    // Developer-only behaviour is gated by the ALLOWLIST (AGENTS.md): `!== 'production'` would also
    // admit staging.
    if (isDeveloperEnvironment(env.APP_ENV)) return;
    if (!env.PORTAL_SESSION_SECRET)
      ctx.addIssue({
        code: 'custom',
        path: ['PORTAL_SESSION_SECRET'],
        message: 'is required outside development and test (openssl rand -base64 48)',
      });
    if (!env.PORTAL_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['PORTAL_KEY'],
        message: 'is required outside development and test, or every user shares one rate limit',
      });
  });

/** Development and test only (the schema refuses its absence anywhere else). Never a secret. */
const LOCAL_SESSION_SECRET = 'local-development-only-portal-session-secret';

export type PortalEnv = Omit<z.infer<typeof PortalEnvSchema>, 'PORTAL_SESSION_SECRET'> & {
  PORTAL_SESSION_SECRET: string;
};

/** Read at REQUEST time (pages are dynamic), so one build artefact can be promoted between environments. */
export function portalEnv(source: NodeJS.ProcessEnv = process.env): PortalEnv {
  const env = parseEnv(PortalEnvSchema, source);
  return {
    ...env,
    PORTAL_SESSION_SECRET: env.PORTAL_SESSION_SECRET ?? LOCAL_SESSION_SECRET,
  };
}

/** Anywhere but a developer's machine or a test run: secure cookies, real secrets. */
export function isDeployed(env: Pick<PortalEnv, 'APP_ENV'>): boolean {
  return !isDeveloperEnvironment(env.APP_ENV);
}
