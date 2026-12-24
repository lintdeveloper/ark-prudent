import {
  AppEnvironmentSchema,
  booleanFlagField,
  httpUrlField,
  logLevelField,
  parseEnv,
  portField,
  postgresUrlField,
} from '@ark-prudent/validation';
import { z } from 'zod';

export const PlatformConfigSchema = z
  .object({
    APP_ENV: AppEnvironmentSchema,
    PORT: portField,
    LOG_LEVEL: logLevelField.default('info'),
    DATABASE_URL: postgresUrlField,
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    OPENAPI_ENABLED: booleanFlagField.default(false),
    /** Where evidence files are kept (ADR-026). Deployed, this must be a persistent volume. */
    EVIDENCE_DIR: z.string().min(1).default('var/evidence'),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      )
      .pipe(z.array(httpUrlField)),
    /**
     * Signs session tokens (Better Auth's secret, ADR-013). At least 32 characters of randomness:
     * `openssl rand -base64 48`. Rotating it signs everyone out.
     */
    AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    /** The API's own public URL (Better Auth's baseURL). */
    API_PUBLIC_URL: httpUrlField.default('http://localhost:3100'),
    /** Each portal's public origin: links in emails are built from these, never from a Host header. */
    PORTAL_URL_ADMIN: httpUrlField.default('http://localhost:3101'),
    PORTAL_URL_INVESTOR: httpUrlField.default('http://localhost:3102'),
    PORTAL_URL_INVESTEE: httpUrlField.default('http://localhost:3103'),
    /**
     * Shared keys the portal SERVERS send as `x-portal-key`. Only a request carrying one is trusted
     * to report the end user's IP in `x-forwarded-for` (for rate limiting); anyone else is limited
     * by their own connection address. Comma-separated, each at least 32 characters.
     */
    PORTAL_KEYS: z
      .string()
      .default('')
      .transform((s) =>
        s
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().min(32, 'each portal key must be at least 32 characters'))),
    /** Session lifetimes (ADR-013 §4, OWASP ranges). */
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
    SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).max(24).default(8),
    /** Sign-in attempts per client IP per minute. Tests raise it; the per-email limit stays fixed. */
    AUTH_RATE_LIMIT_PER_IP: z.coerce.number().int().min(1).max(10_000).default(30),
  })
  .superRefine((c, ctx) => {
    // Refuse at boot what would otherwise be a documented-but-unenforced rule.
    const deployed = c.APP_ENV === 'staging' || c.APP_ENV === 'production';
    if (deployed) {
      for (const key of [
        'API_PUBLIC_URL',
        'PORTAL_URL_ADMIN',
        'PORTAL_URL_INVESTOR',
        'PORTAL_URL_INVESTEE',
      ] as const) {
        if (!c[key].startsWith('https://'))
          ctx.addIssue({ code: 'custom', path: [key], message: 'must be https in staging and production' });
      }
      if (c.PORTAL_KEYS.length === 0)
        ctx.addIssue({
          code: 'custom',
          path: ['PORTAL_KEYS'],
          message: 'required in staging and production, or every user shares the portal server IP limit',
        });
    }
    if (c.APP_ENV === 'production' && c.OPENAPI_ENABLED) {
      ctx.addIssue({ code: 'custom', path: ['OPENAPI_ENABLED'], message: 'must be false in production' });
    }
  });

export type PlatformConfig = z.infer<typeof PlatformConfigSchema>;
export const PLATFORM_CONFIG = Symbol('PLATFORM_CONFIG');

export function loadPlatformConfig(source: Record<string, string | undefined> = process.env): PlatformConfig {
  return parseEnv(PlatformConfigSchema, source);
}
