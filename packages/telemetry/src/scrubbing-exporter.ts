import { SpanKind } from '@opentelemetry/api';
import type { ExportResult } from '@opentelemetry/core';
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace';
import { scrubAttributes } from './attributes';

/**
 * Wraps the real exporter: every span is reduced to what may leave the process before it is
 * handed on. Here, at the one exit, rather than in each instrumentation's hooks, so nothing that
 * an instrumentation (or a library with its own spans, such as better-auth) adds can bypass it.
 */
export class ScrubbingSpanExporter implements SpanExporter {
  constructor(private readonly next: SpanExporter) {}

  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    this.next.export(spans.map(scrubSpan), resultCallback);
  }

  shutdown(): Promise<void> {
    return this.next.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.next.forceFlush?.() ?? Promise.resolve();
  }
}

/**
 * A copy of the span with only allowed attributes. Also dropped: the status MESSAGE (an error's
 * message can quote input), every event but `exception`, and from that one everything but the
 * exception's type (its message and stack can quote input too; the log line carries the error),
 * and link attributes. A server span also loses the host and port its client named.
 */
export function scrubSpan(span: ReadableSpan): ReadableSpan {
  return {
    name: span.name,
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    duration: span.duration,
    ended: span.ended,
    status: { code: span.status.code },
    attributes: scrubAttributes(span.attributes, { server: span.kind === SpanKind.SERVER }),
    links: span.links.map((link) => ({ context: link.context })),
    events: span.events
      .filter((event) => event.name === 'exception')
      .map((event) => ({
        name: event.name,
        time: event.time,
        attributes:
          typeof event.attributes?.['exception.type'] === 'string'
            ? { 'exception.type': event.attributes['exception.type'] }
            : {},
      })),
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
}
