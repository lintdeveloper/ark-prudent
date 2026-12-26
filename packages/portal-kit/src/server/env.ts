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
    /**
     * Where the pages' data comes from. `demo`: the sample book, with sample accounts and no
     * password, so the screens can be tried before the API is wired. `api`: the Prudent API.
     * Defaults to `demo` in development and test and to `api` everywhere else, where demo is refused.
     */
    PORTAL_DATA: z.enum(['demo', 'api']).optional(),
  })
  .superRefine((env, ctx) => {
    // Developer-only behaviour is gated by the ALLOWLIST (AGENTS.md): `!== 'production'` would also
    // admit staging. Demo mode signs anyone in as any sample person with no password, so a reachable
    // host never runs it; a reviewer-facing deployment uses `api` with real accounts.
    if (isDeveloperEnvironment(env.APP_ENV)) return;
    if (env.PORTAL_DATA === 'demo')
      ctx.addIssue({
        code: 'custom',
        path: ['PORTAL_DATA'],
        message: 'can be demo only in development and test: demo sign-in needs no password',
      });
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
    PORTAL_DATA: env.PORTAL_DATA ?? (isDeveloperEnvironment(env.APP_ENV) ? 'demo' : 'api'),
  };
}

/** Anywhere but a developer's machine or a test run: secure cookies, real secrets. */
export function isDeployed(env: Pick<PortalEnv, 'APP_ENV'>): boolean {
  return !isDeveloperEnvironment(env.APP_ENV);
}
