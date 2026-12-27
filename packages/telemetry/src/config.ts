import { deployedOtlpEndpointIssue, httpUrlField, otlpEndpointIssue } from '@ark-prudent/validation';
import { z } from 'zod';

/** An unset variable and an empty one (`OTEL_EXPORTER_OTLP_ENDPOINT=` in an env file) mean the same. */
const blankAsUnset = (v: unknown) => (v === '' ? undefined : v);

/**
 * Telemetry settings, shared by both backends' config schemas and by `startTelemetry`, which reads
 * them before the rest of the configuration (it must run before the instrumented modules load).
 *
 * - `OTEL_EXPORTER_OTLP_ENDPOINT`: the collector's base URL (OTLP over HTTP; `/v1/traces` and
 *   `/v1/metrics` are appended). UNSET MEANS OFF: no exporter, no instrumentation, nothing sent.
 *   No backend has been approved (ADR-017), so off is the deployed default.
 * - `OTEL_METRIC_EXPORT_INTERVAL`: milliseconds between metric exports (the OpenTelemetry name).
 *
 * A collector's credentials go in `OTEL_EXPORTER_OTLP_HEADERS` (`key=value,…`), which the OTLP
 * exporter reads itself; it is a secret and is never parsed or logged here.
 */
export const telemetryConfigShape = {
  OTEL_EXPORTER_OTLP_ENDPOINT: z.preprocess(blankAsUnset, httpUrlField.optional()),
  OTEL_METRIC_EXPORT_INTERVAL: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
};

/**
 * Everywhere: no query string or fragment. Deployed, also https and no credentials in the URL.
 */
export function telemetryConfigIssues(
  c: { APP_ENV: string; OTEL_EXPORTER_OTLP_ENDPOINT?: string | undefined },
  addIssue: (issue: { path: string[]; message: string }) => void,
): void {
  if (!c.OTEL_EXPORTER_OTLP_ENDPOINT) return;
  const deployed = c.APP_ENV === 'staging' || c.APP_ENV === 'production';
  const issue = (deployed ? deployedOtlpEndpointIssue : otlpEndpointIssue)(c.OTEL_EXPORTER_OTLP_ENDPOINT);
  if (issue) addIssue({ path: ['OTEL_EXPORTER_OTLP_ENDPOINT'], message: issue });
}
