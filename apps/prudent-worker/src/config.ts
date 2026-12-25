import { AppEnvironmentSchema, logLevelField, parseEnv, postgresUrlField } from '@ark-prudent/validation';
import { z } from 'zod';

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
  })
  .transform((c) => ({
    ...c,
    SMTP_URL:
      c.SMTP_URL ?? (c.APP_ENV === 'staging' || c.APP_ENV === 'production' ? '' : 'smtp://127.0.0.1:1025'),
  }))
  .refine((c) => c.SMTP_URL !== '', { path: ['SMTP_URL'], message: 'required in staging and production' });
export type WorkerConfig = z.infer<typeof WorkerConfigSchema>;
export const WORKER_CONFIG = Symbol('WORKER_CONFIG');

export function loadWorkerConfig(source: Record<string, string | undefined> = process.env): WorkerConfig {
  return parseEnv(WorkerConfigSchema, source);
}
