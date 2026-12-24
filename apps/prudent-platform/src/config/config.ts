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
    AUTH_ISSUER: httpUrlField.optional(),
    AUTH_JWKS_URL: httpUrlField.optional(),
  })
  .superRefine((c, ctx) => {
    // Refuse at boot what would otherwise be a documented-but-unenforced rule.
    const deployed = c.APP_ENV === 'staging' || c.APP_ENV === 'production';
    if (deployed && (!c.AUTH_ISSUER || !c.AUTH_JWKS_URL)) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_ISSUER'],
        message: 'required with AUTH_JWKS_URL in staging and production',
      });
    }
    if ((c.AUTH_ISSUER === undefined) !== (c.AUTH_JWKS_URL === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_JWKS_URL'],
        message: 'set AUTH_ISSUER and AUTH_JWKS_URL together',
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
