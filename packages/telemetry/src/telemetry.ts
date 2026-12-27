import { AppEnvironmentSchema, parseEnv } from '@ark-prudent/validation';
import { z } from 'zod';
import { telemetryConfigIssues, telemetryConfigShape } from './config';
import type { Telemetry } from './types';

export type { Telemetry } from './types';

/** Telemetry is off: nothing is registered, so every span and metric call is the API's no-op. */
export const TELEMETRY_OFF: Telemetry = Object.freeze({
  enabled: false,
  shutdown: () => Promise.resolve(),
});

export const TelemetryEnvSchema = z
  .object({ APP_ENV: AppEnvironmentSchema, ...telemetryConfigShape })
  .superRefine((c, ctx) => telemetryConfigIssues(c, (issue) => ctx.addIssue({ code: 'custom', ...issue })));

/**
 * Start telemetry for a backend, from the environment, BEFORE the application is loaded. With no
 * `OTEL_EXPORTER_OTLP_ENDPOINT` it returns `TELEMETRY_OFF` and loads none of the SDK: no exporter,
 * no instrumentation, no patched modules (ADR-017: no backend is approved, so this is the default).
 * An invalid setting throws `EnvValidationError`, naming the key and never the value.
 */
export async function startTelemetry(
  service: { name: string; version?: string },
  source: Record<string, string | undefined> = process.env,
): Promise<Telemetry> {
  const c = parseEnv(TelemetryEnvSchema, source);
  if (!c.OTEL_EXPORTER_OTLP_ENDPOINT) return TELEMETRY_OFF;
  const { otlpExporters, startSdk } = await import('./sdk.js');
  return startSdk({
    serviceName: service.name,
    ...(service.version ? { serviceVersion: service.version } : {}),
    appEnv: c.APP_ENV,
    esmLoaderHook: true,
    ...otlpExporters(c.OTEL_EXPORTER_OTLP_ENDPOINT, c.OTEL_METRIC_EXPORT_INTERVAL),
  });
}
