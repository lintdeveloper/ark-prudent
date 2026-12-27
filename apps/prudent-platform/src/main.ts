import { config as loadDotenv } from 'dotenv';
import { bootFailureText, startTelemetry } from '@ark-prudent/telemetry';

/**
 * Telemetry starts FIRST, before the application is loaded (ARK-41, ADR-017): the OpenTelemetry
 * instrumentations patch http, express and pg as those modules are first required, so a module
 * loaded earlier would go untraced. Only dotenv and the telemetry entry point (which loads no SDK
 * unless OTEL_EXPORTER_OTLP_ENDPOINT is set) are imported above; the application comes in below.
 */
async function main(): Promise<void> {
  // Local development only: a real environment injects variables; .env is never shipped.
  loadDotenv({ quiet: true });
  const telemetry = await startTelemetry({ name: 'prudent-platform' });
  const { bootstrap } = await import('./server.js');
  await bootstrap(telemetry);
}

main().catch((error: unknown) => {
  // A config error names the offending keys, never their values; anything else prints its stack.
  console.error(bootFailureText(error));
  process.exit(1);
});
