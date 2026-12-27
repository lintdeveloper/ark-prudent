import {
  type Attributes,
  type Counter,
  context,
  type Histogram,
  isSpanContextValid,
  type MeterProvider,
  metrics,
  ROOT_CONTEXT,
  type Span,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';

/**
 * What the application code uses: spans around work no instrumentation can see (the worker's relay,
 * consumers and scheduled jobs) and a few counters. Built on the OpenTelemetry API only, so with
 * telemetry off every call is the API's no-op: no SDK is loaded, nothing is recorded.
 *
 * Attributes set here are our own (`ark.*`): ids, types, counts and outcomes, never a value a
 * person typed. The exporter drops anything else regardless (attributes.ts).
 */
const SCOPE = 'ark-prudent';

/**
 * Run `fn` inside a span. An error is recorded on the span and rethrown. `root` starts a new trace
 * rather than joining the current one (a scheduled job's unit of work).
 */
export function withSpan<T>(
  name: string,
  attributes: Attributes,
  fn: (span: Span) => Promise<T>,
  options: { root?: boolean } = {},
): Promise<T> {
  const parent = options.root ? ROOT_CONTEXT : context.active();
  return trace.getTracer(SCOPE).startActiveSpan(name, { attributes }, parent, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      span.recordException(error instanceof Error ? error : String(error));
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}

/**
 * The active trace and span ids, for a log line (pino `mixin`), so a log and its trace join. Empty
 * when no span is active, which is always the case with telemetry off.
 */
export function traceLogFields(): { trace_id?: string; span_id?: string } {
  const span = trace.getSpanContext(context.active());
  return span && isSpanContextValid(span) ? { trace_id: span.traceId, span_id: span.spanId } : {};
}

// Instruments belong to the meter provider they were made from. They are made on first use and
// remade if the provider changes, never at import: one made before the SDK registered its provider
// would be the no-op one for the life of the process.
type Instruments = { alerts: Counter; outbox: Counter; outboxLag: Histogram; seals: Counter };
let instruments: { provider: MeterProvider; made: Instruments } | undefined;
function get(): Instruments {
  const provider = metrics.getMeterProvider();
  if (instruments?.provider === provider) return instruments.made;
  const meter = metrics.getMeter(SCOPE);
  const made: Instruments = {
    alerts: meter.createCounter('ark.alerts.raised', {
      description: 'Risk alerts raised, counted after the raising transaction commits',
      unit: '{alert}',
    }),
    outbox: meter.createCounter('ark.outbox.events', {
      description: 'Outbox events the relay finished with, by type and outcome',
      unit: '{event}',
    }),
    outboxLag: meter.createHistogram('ark.outbox.lag', {
      description: 'From an event occurring to the relay publishing it',
      unit: 's',
      advice: { explicitBucketBoundaries: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 300, 900, 3600] },
    }),
    seals: meter.createCounter('ark.audit.seals', {
      description: 'Audit trail seals written',
      unit: '{seal}',
    }),
  };
  instruments = { provider, made };
  return made;
}

export type OutboxOutcome = 'published' | 'retry_scheduled' | 'dead_lettered' | 'lease_lost';

export const appMetrics = {
  alertRaised(rule: string): void {
    get().alerts.add(1, { 'ark.rule': rule });
  },
  outboxEvent(eventType: string, outcome: OutboxOutcome, lagSeconds?: number): void {
    get().outbox.add(1, { 'ark.event_type': eventType, 'ark.outcome': outcome });
    if (lagSeconds !== undefined && Number.isFinite(lagSeconds))
      get().outboxLag.record(Math.max(0, lagSeconds), { 'ark.event_type': eventType });
  },
  auditSealWritten(): void {
    get().seals.add(1);
  },
};

export { type Span, SpanStatusCode } from '@opentelemetry/api';
