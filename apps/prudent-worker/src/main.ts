import { config as loadDotenv } from 'dotenv';
import { startTelemetry } from '@ark-prudent/telemetry';

/**
 * Telemetry starts FIRST, before the worker is loaded (ARK-41, ADR-017): the OpenTelemetry
 * instrumentations patch pg and fetch as they are first required. It loads no SDK unless
 * OTEL_EXPORTER_OTLP_ENDPOINT is set.
 */
async function main(): Promise<void> {
  loadDotenv({ quiet: true });
  const telemetry = await startTelemetry({ name: 'prudent-worker' });
  const { bootstrap } = await import('./run.js');
  await bootstrap(telemetry);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
