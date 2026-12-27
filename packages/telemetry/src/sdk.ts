import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { context, diag, DiagLogLevel, metrics, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { ExpressInstrumentation, ExpressLayerType } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  createAllowListAttributesProcessor,
  type IMetricReader,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  AlwaysOnSampler,
  BatchSpanProcessor,
  SimpleSpanProcessor,
  type SpanExporter,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { ALLOWED_ATTRIBUTES, OWN_METRIC_ATTRIBUTES } from './attributes';
import { ScrubbingSpanExporter } from './scrubbing-exporter';
import type { Telemetry } from './types';

/** How long shutdown may spend flushing, so it always fits inside the process's own grace period. */
export const FLUSH_TIMEOUT_MS = 3_000;

export type SdkOptions = {
  serviceName: string;
  serviceVersion?: string;
  appEnv: string;
  /** Where spans go. Always wrapped in the scrubbing exporter: there is no way to skip it. */
  spanExporter: SpanExporter;
  metricReader?: IMetricReader;
  /** Export each span as it ends (tests); otherwise batched. */
  simpleProcessor?: boolean;
  /**
   * Install the ESM loader hook, for instrumented modules loaded by `import` rather than `require`.
   * The backends need it: NestJS 12 is ESM and imports Express, which `require` hooks never see,
   * so without it a request span carries no route. Off in unit tests, which load through Vitest.
   */
  esmLoaderHook?: boolean;
};

/** The modules the ESM hook may wrap; nothing else pays for it. */
export const ESM_INSTRUMENTED_MODULES = ['express', 'pg', 'pg-pool'];

/** The OTLP/HTTP exporters for an endpoint: `/v1/traces` and `/v1/metrics` under its base URL. */
export function otlpExporters(endpoint: string, metricIntervalMs: number) {
  const base = endpoint.endsWith('/') ? endpoint : `${endpoint}/`;
  return {
    spanExporter: new OTLPTraceExporter({ url: `${base}v1/traces` }),
    metricReader: new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({ url: `${base}v1/metrics` }),
      exportIntervalMillis: metricIntervalMs,
      exportTimeoutMillis: Math.min(metricIntervalMs, 30_000),
    }),
  };
}

/**
 * Start tracing and metrics: providers, context propagation inside the process, and the
 * instrumentations (inbound and outbound HTTP, Express routes, fetch, PostgreSQL). Must run before
 * the instrumented modules are first required, which is why the backends start it at the top of
 * `main` and load the application afterwards.
 *
 * No propagator is registered on purpose: a `traceparent` from a caller is not trusted (it would let
 * any client choose our trace ids or switch sampling off), and outbound calls to third parties do
 * not carry ours. Every request starts its own trace, and every span is kept (AlwaysOn).
 */
export function startSdk(options: SdkOptions): Telemetry {
  diag.setLogger(
    {
      error: (message) => console.error(`telemetry: ${message}`),
      warn: () => undefined,
      info: () => undefined,
      debug: () => undefined,
      verbose: () => undefined,
    },
    DiagLogLevel.ERROR,
  );
  const resource = resourceFromAttributes({
    'service.name': options.serviceName,
    ...(options.serviceVersion ? { 'service.version': options.serviceVersion } : {}),
    'deployment.environment.name': options.appEnv,
  });
  const exporter = new ScrubbingSpanExporter(options.spanExporter);
  const tracerProvider = new TracerProvider({
    resource,
    sampler: new AlwaysOnSampler(),
    spanProcessors: [
      options.simpleProcessor ? new SimpleSpanProcessor({ exporter }) : new BatchSpanProcessor({ exporter }),
    ],
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: options.metricReader ? [options.metricReader] : [],
    // The same allowlist as spans, for every instrument, ours and the instrumentations'.
    views: [
      {
        instrumentName: '*',
        attributesProcessors: [
          createAllowListAttributesProcessor([...ALLOWED_ATTRIBUTES, ...OWN_METRIC_ATTRIBUTES]),
        ],
      },
    ],
  });

  if (options.esmLoaderHook)
    register('@opentelemetry/instrumentation/hook.mjs', pathToFileURL(__filename), {
      data: { include: ESM_INSTRUMENTED_MODULES },
    });

  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  trace.setGlobalTracerProvider(tracerProvider);
  metrics.setGlobalMeterProvider(meterProvider);

  const unregister = registerInstrumentations({
    tracerProvider,
    meterProvider,
    instrumentations: [
      new HttpInstrumentation({
        // Liveness and readiness probes every few seconds would bury the traffic.
        ignoreIncomingRequestHook: (req) => (req.url ?? '').startsWith('/health'),
      }),
      new ExpressInstrumentation({
        // The route template on the request span is what we want; a span per middleware is noise.
        ignoreLayersType: [ExpressLayerType.MIDDLEWARE, ExpressLayerType.ROUTER],
      }),
      new UndiciInstrumentation(),
      new PgInstrumentation({
        // A query outside any request or job (pool housekeeping, the outbox poll that found
        // nothing) is not worth a trace of its own.
        requireParentSpan: true,
        // Never record bind parameter values.
        enhancedDatabaseReporting: false,
        addSqlCommenterCommentToQueries: false,
      }),
    ],
  });

  let stopped: Promise<void> | undefined;
  return {
    enabled: true,
    shutdown: () =>
      (stopped ??= (async () => {
        const flush = Promise.allSettled([tracerProvider.shutdown(), meterProvider.shutdown()]);
        const timeout = new Promise<void>((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS).unref());
        await Promise.race([flush, timeout]);
        unregister();
        trace.disable();
        metrics.disable();
        context.disable();
      })()),
  };
}
