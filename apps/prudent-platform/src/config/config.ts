import {
  AppEnvironmentSchema,
  booleanFlagField,
  deployedPostgresUrlIssue,
  httpsUrlIssue,
  httpUrlField,
  logLevelField,
  parseEnv,
  portField,
  postgresUrlField,
} from '@ark-prudent/validation';
import { z } from 'zod';
import { developmentAuditSealKey, parseAuditSealPublicKeys } from '@ark-prudent/database';
import { telemetryConfigIssues, telemetryConfigShape } from '@ark-prudent/telemetry';

export const PlatformConfigSchema = z
  .object({
    APP_ENV: AppEnvironmentSchema,
    PORT: portField,
    LOG_LEVEL: logLevelField.default('info'),
    DATABASE_URL: postgresUrlField,
    /**
     * Better Auth's own connection, as prudent_auth: the ONLY role that may touch the authentication
     * tables (ADR-036). Must be a different role from DATABASE_URL's.
     */
    AUTH_DATABASE_URL: postgresUrlField,
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    OPENAPI_ENABLED: booleanFlagField.default(false),
    /** Where evidence files are kept (ADR-026). Deployed, this must be a persistent volume. */
    EVIDENCE_DIR: z.string().min(1).default('var/evidence'),
    /**
     * `disk` keeps evidence under EVIDENCE_DIR; `s3` in a private S3-compatible bucket, Cloudflare R2
     * deployed (ADR-032). The S3_* settings are required with `s3` and ignored otherwise.
     */
    EVIDENCE_STORAGE: z.enum(['disk', 's3']).default('disk'),
    /** R2: `https://<account id>.r2.cloudflarestorage.com` (or the `.eu.` jurisdiction endpoint). */
    S3_ENDPOINT: httpUrlField.optional(),
    S3_REGION: z.string().min(1).default('auto'),
    S3_BUCKET: z.string().min(3).max(63).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    /** Local S3 servers need path-style URLs; R2 accepts either. */
    S3_FORCE_PATH_STYLE: booleanFlagField.default(false),
    /**
     * How often the scheduled alert rules (adverse price, overdue milestone) run for every tenant,
     * in seconds (ADR-032). 0 turns the schedule off; POST /v1/alerts/evaluate still runs them.
     */
    ALERT_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(0).max(86_400).default(900),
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
    /**
     * Public keys that audit seals are checked with (ADR-039): base64 SPKI DER, comma-separated,
     * from `audit:keygen`. Keep a retired key listed while seals it made exist. Required in staging
     * and production, which refuse the published development key; development and test default to it.
     */
    AUDIT_SEAL_PUBLIC_KEYS: z.string().optional(),
    /** Sign-in attempts per client IP per minute. Tests raise it; the per-email limit stays fixed. */
    AUTH_RATE_LIMIT_PER_IP: z.coerce.number().int().min(1).max(10_000).default(30),
    /**
     * OpenTelemetry (ARK-41, ADR-017): unset OTEL_EXPORTER_OTLP_ENDPOINT means telemetry is off.
     * Read and started by main.ts before the application loads; validated here too, so the rules
     * sit with the rest of the configuration.
     */
    ...telemetryConfigShape,
  })
  .transform((c) => ({
    ...c,
    AUDIT_SEAL_PUBLIC_KEYS:
      c.AUDIT_SEAL_PUBLIC_KEYS ??
      (c.APP_ENV === 'staging' || c.APP_ENV === 'production' ? '' : developmentAuditSealKey().publicKey),
  }))
  .superRefine((c, ctx) => {
    telemetryConfigIssues(c, (issue) => ctx.addIssue({ code: 'custom', ...issue }));
    if (c.EVIDENCE_STORAGE === 's3')
      for (const key of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)
        if (!c[key])
          ctx.addIssue({ code: 'custom', path: [key], message: 'required when EVIDENCE_STORAGE is s3' });
    if (databaseUser(c.AUTH_DATABASE_URL) === databaseUser(c.DATABASE_URL))
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_DATABASE_URL'],
        message: 'must sign in as a different role from DATABASE_URL (prudent_auth, ADR-036)',
      });
    let sealKeys = 0;
    try {
      const keys = parseAuditSealPublicKeys(c.AUDIT_SEAL_PUBLIC_KEYS);
      sealKeys = keys.size;
      if (
        (c.APP_ENV === 'staging' || c.APP_ENV === 'production') &&
        keys.has(developmentAuditSealKey().keyId)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['AUDIT_SEAL_PUBLIC_KEYS'],
          message: 'includes the published development key, which anyone can sign with',
        });
    } catch {
      ctx.addIssue({
        code: 'custom',
        path: ['AUDIT_SEAL_PUBLIC_KEYS'],
        message: 'holds a key that is not base64 Ed25519 SPKI',
      });
    }
    // Refuse at boot what would otherwise be a documented-but-unenforced rule.
    const deployed = c.APP_ENV === 'staging' || c.APP_ENV === 'production';
    if (deployed && sealKeys === 0)
      ctx.addIssue({
        code: 'custom',
        path: ['AUDIT_SEAL_PUBLIC_KEYS'],
        message: 'required in staging and production (ADR-039)',
      });
    if (deployed) {
      for (const key of ['DATABASE_URL', 'AUTH_DATABASE_URL'] as const) {
        const issue = deployedPostgresUrlIssue(c[key]);
        if (issue) ctx.addIssue({ code: 'custom', path: [key], message: issue });
      }
      if (c.EVIDENCE_STORAGE !== 's3')
        ctx.addIssue({
          code: 'custom',
          path: ['EVIDENCE_STORAGE'],
          message: 'must be s3 in staging and production: local disk is lost with the container (ADR-032)',
        });
      if (c.S3_ENDPOINT && httpsUrlIssue(c.S3_ENDPOINT))
        ctx.addIssue({
          code: 'custom',
          path: ['S3_ENDPOINT'],
          message: 'must be https in staging and production',
        });
      c.CORS_ORIGINS.forEach((origin, i) => {
        if (httpsUrlIssue(origin))
          ctx.addIssue({
            code: 'custom',
            path: ['CORS_ORIGINS', i],
            message: 'must be https in staging and production',
          });
      });
      for (const key of [
        'API_PUBLIC_URL',
        'PORTAL_URL_ADMIN',
        'PORTAL_URL_INVESTOR',
        'PORTAL_URL_INVESTEE',
      ] as const) {
        if (!c[key].startsWith('https://'))
          ctx.addIssue({ code: 'custom', path: [key], message: 'must be https in staging and production' });
      }
      if (!looksRandom(c.AUTH_SECRET))
        ctx.addIssue({
          code: 'custom',
          path: ['AUTH_SECRET'],
          message: 'must be random in staging and production (openssl rand -base64 48), not a placeholder',
        });
      if (c.PORTAL_KEYS.some((k) => !looksRandom(k)))
        ctx.addIssue({
          code: 'custom',
          path: ['PORTAL_KEYS'],
          message: 'each must be random in staging and production (openssl rand -base64 32)',
        });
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

/** The role a PostgreSQL URL signs in as, or the whole URL when it cannot be parsed (never equal). */
function databaseUser(url: string): string {
  try {
    return decodeURIComponent(new URL(url).username);
  } catch {
    return url;
  }
}

/**
 * A deployed secret must not be a placeholder (the published example is long enough to pass a
 * length rule) and must vary like generated bytes: at least 16 distinct characters, which any
 * `openssl rand -base64 32` output has and no repeated or hand-typed phrase of this length does.
 * A heuristic against mistakes, not a measure of entropy (S1/session-20).
 */
function looksRandom(value: string): boolean {
  if (/replace|change-?me|example|placeholder|secret|password/i.test(value)) return false;
  return new Set(value).size >= 16;
}

export type PlatformConfig = z.infer<typeof PlatformConfigSchema>;
export const PLATFORM_CONFIG = Symbol('PLATFORM_CONFIG');

export function loadPlatformConfig(source: Record<string, string | undefined> = process.env): PlatformConfig {
  return parseEnv(PlatformConfigSchema, source);
}
