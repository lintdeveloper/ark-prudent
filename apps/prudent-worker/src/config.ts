import {
  AppEnvironmentSchema,
  deployedPostgresUrlIssue,
  deployedSmtpUrlIssue,
  logLevelField,
  parseEnv,
  postgresUrlField,
} from '@ark-prudent/validation';
import { z } from 'zod';
import { developmentAuditSealKey, parseAuditSealPrivateKey } from '@ark-prudent/database';
import { telemetryConfigIssues, telemetryConfigShape } from '@ark-prudent/telemetry';

export const WorkerConfigSchema = z
  .object({
    APP_ENV: AppEnvironmentSchema,
    LOG_LEVEL: logLevelField.default('info'),
    DATABASE_URL: postgresUrlField,
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
    WORKER_ID: z.string().min(1).max(100).optional(),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(50).max(60_000).default(1_000),
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
    OUTBOX_LEASE_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(8),
    /** How long shutdown waits for the in-flight batch before giving up. */
    SHUTDOWN_GRACE_MS: z.coerce.number().int().min(0).max(120_000).default(20_000),
    /** Market prices (ADR-028): live fetches, recorded snapshots only (tests, offline demos), or off. */
    MARKET_DATA_MODE: z.enum(['live', 'snapshot', 'off']).default('live'),
    MARKET_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .max(86_400_000)
      .default(15 * 60_000),
    WORKER_HEARTBEAT_FILE: z.string().min(1).default('/tmp/prudent-worker.heartbeat'),
    /** Outgoing mail. Defaults to Mailpit on loopback for development; required when deployed. */
    SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
    MAIL_FROM: z.string().min(3).default('Ark Prudent <no-reply@demo.arkprudent.app>'),
    /**
     * Expired rate-limit buckets (S1/session-21, migration 20270108110000): how often the sweep runs
     * (0 turns it off), and how many rows one run may delete at most.
     */
    RATE_LIMIT_SWEEP_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(86_400_000)
      .default(10 * 60_000),
    RATE_LIMIT_SWEEP_BATCH: z.coerce.number().int().min(1).max(5_000).default(1_000),
    /**
     * Audit trail sealing (ADR-039): the Ed25519 private key, base64 PKCS#8 DER from
     * `pnpm --filter @ark-prudent/database audit:keygen`, and how often heads are sealed (0 turns
     * it off). Development and test default to the published development key; staging and
     * production require their own and refuse that one.
     */
    AUDIT_SEAL_PRIVATE_KEY: z.string().min(40).optional(),
    AUDIT_SEAL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(0)
      .max(86_400_000)
      .default(5 * 60_000),
    /** OpenTelemetry (ARK-41, ADR-017): unset OTEL_EXPORTER_OTLP_ENDPOINT means telemetry is off. */
    ...telemetryConfigShape,
  })
  .transform((c) => ({
    ...c,
    AUDIT_SEAL_PRIVATE_KEY:
      c.AUDIT_SEAL_PRIVATE_KEY ??
      (c.APP_ENV === 'staging' || c.APP_ENV === 'production'
        ? undefined
        : developmentAuditSealKey().privateKey),
    SMTP_URL:
      c.SMTP_URL ?? (c.APP_ENV === 'staging' || c.APP_ENV === 'production' ? '' : 'smtp://127.0.0.1:1025'),
  }))
  .superRefine((c, ctx) => {
    telemetryConfigIssues(c, (issue) => ctx.addIssue({ code: 'custom', ...issue }));
    if (c.AUDIT_SEAL_PRIVATE_KEY !== undefined) {
      try {
        parseAuditSealPrivateKey(c.AUDIT_SEAL_PRIVATE_KEY);
      } catch {
        // Never the value: it is the signing key.
        ctx.addIssue({
          code: 'custom',
          path: ['AUDIT_SEAL_PRIVATE_KEY'],
          message: 'is not a base64 Ed25519 PKCS#8 key',
        });
      }
    }
    if (c.SMTP_URL === '') {
      ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'required in staging and production' });
      return;
    }
    if (c.APP_ENV !== 'staging' && c.APP_ENV !== 'production') return;
    // Deployed transport rules (S1/session-21, Workstream G), shared with the API.
    const db = deployedPostgresUrlIssue(c.DATABASE_URL);
    if (db) ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: db });
    const smtp = deployedSmtpUrlIssue(c.SMTP_URL);
    if (smtp) ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: smtp });
    if (c.AUDIT_SEAL_PRIVATE_KEY === developmentAuditSealKey().privateKey)
      ctx.addIssue({
        code: 'custom',
        path: ['AUDIT_SEAL_PRIVATE_KEY'],
        message: 'is the published development key; generate one with audit:keygen',
      });
    if (!c.AUDIT_SEAL_PRIVATE_KEY || c.AUDIT_SEAL_INTERVAL_MS === 0)
      ctx.addIssue({
        code: 'custom',
        path: ['AUDIT_SEAL_PRIVATE_KEY'],
        message: 'required in staging and production, with sealing on (AUDIT_SEAL_INTERVAL_MS > 0)',
      });
  });
export type WorkerConfig = z.infer<typeof WorkerConfigSchema>;
export const WORKER_CONFIG = Symbol('WORKER_CONFIG');

export function loadWorkerConfig(source: Record<string, string | undefined> = process.env): WorkerConfig {
  return parseEnv(WorkerConfigSchema, source);
}
