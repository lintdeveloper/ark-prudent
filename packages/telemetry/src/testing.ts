import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
  type ResourceMetrics,
} from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace';
import { startSdk } from './sdk';

/**
 * Tests only (`@ark-prudent/telemetry/testing`): the real SDK wiring, with in-memory exporters in
 * place of OTLP. Spans are recorded AFTER scrubbing, so a test sees exactly what would leave the
 * process. Kept out of the main entry so the backends never load the SDK unless it is switched on.
 */
export function startInMemoryTelemetry(serviceName = 'telemetry-test') {
  const spanExporter = new InMemorySpanExporter();
  const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const metricReader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: 3_600_000,
  });
  const telemetry = startSdk({
    serviceName,
    appEnv: 'test',
    spanExporter,
    metricReader,
    simpleProcessor: true,
  });
  return {
    telemetry,
    spans: (): ReadableSpan[] => spanExporter.getFinishedSpans(),
    metrics: async (): Promise<ResourceMetrics[]> => {
      await metricReader.forceFlush();
      return metricExporter.getMetrics();
    },
  };
}
