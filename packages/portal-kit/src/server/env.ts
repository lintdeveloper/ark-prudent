import 'server-only';
import { AppEnvironmentSchema, httpUrlField, parseEnv } from '@ark-prudent/validation';
import { z } from 'zod';

const DEPLOYED = new Set(['staging', 'production']);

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
    /**
     * Where the pages' data comes from. `demo`: the in-memory sample book, with sample accounts and
     * no password, so the screens can be tried before the API is wired. `api`: the Prudent API.
     * Defaults to `demo` in development and test; a deployed portal must say which it serves.
     */
    PORTAL_DATA: z.enum(['demo', 'api']).optional(),
  })
  .superRefine((env, ctx) => {
    // Demo mode signs anyone in as any sample person with no password. A staging host may show it
    // to a reviewer; production must never start that way.
    if (env.APP_ENV === 'production' && env.PORTAL_DATA === 'demo')
      ctx.addIssue({
        code: 'custom',
        path: ['PORTAL_DATA'],
        message: 'cannot be demo in production: demo sign-in needs no password',
      });
    if (DEPLOYED.has(env.APP_ENV) && !env.PORTAL_DATA)
      ctx.addIssue({
        code: 'custom',
        path: ['PORTAL_DATA'],
        message: 'is required in staging and production (demo or api)',
      });
    if (DEPLOYED.has(env.APP_ENV) && !env.PORTAL_SESSION_SECRET)
      ctx.addIssue({
        code: 'custom',
        path: ['PORTAL_SESSION_SECRET'],
        message: 'is required in staging and production (openssl rand -base64 48)',
      });
    if (DEPLOYED.has(env.APP_ENV) && !env.PORTAL_KEY)
      ctx.addIssue({
        code: 'custom',
        path: ['PORTAL_KEY'],
        message: 'is required in staging and production, or every user shares one rate limit',
      });
  });

/** Development and test only (the schema refuses its absence anywhere else). Never a secret. */
const LOCAL_SESSION_SECRET = 'local-development-only-portal-session-secret';

export type PortalEnv = Omit<z.infer<typeof PortalEnvSchema>, 'PORTAL_SESSION_SECRET' | 'PORTAL_DATA'> & {
  PORTAL_SESSION_SECRET: string;
  PORTAL_DATA: 'demo' | 'api';
};

/** Read at REQUEST time (pages are dynamic), so one build artefact can be promoted between environments. */
export function portalEnv(source: NodeJS.ProcessEnv = process.env): PortalEnv {
  const env = parseEnv(PortalEnvSchema, source);
  return {
    ...env,
    PORTAL_SESSION_SECRET: env.PORTAL_SESSION_SECRET ?? LOCAL_SESSION_SECRET,
    PORTAL_DATA: env.PORTAL_DATA ?? 'demo',
  };
}

export function isDeployed(env: Pick<PortalEnv, 'APP_ENV'>): boolean {
  return DEPLOYED.has(env.APP_ENV);
}
