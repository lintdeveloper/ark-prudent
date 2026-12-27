import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvValidationError } from '@ark-prudent/validation';
import { appMetrics, traceLogFields, withSpan } from './instrument';
import { TELEMETRY_OFF, type Telemetry, startTelemetry } from './telemetry';
import { otlpSignalUrl } from './sdk';
import { startInMemoryTelemetry } from './testing';

let running: Telemetry | undefined;
afterEach(async () => {
  await running?.shutdown();
  running = undefined;
});

describe('startTelemetry: off unless an endpoint is configured', () => {
  it.each([
    ['unset', {}],
    ['empty', { OTEL_EXPORTER_OTLP_ENDPOINT: '' }],
  ])('is off with the endpoint %s, and nothing records', async (_label, extra) => {
    running = await startTelemetry({ name: 'svc' }, { APP_ENV: 'production', ...extra });
    expect(running).toBe(TELEMETRY_OFF);
    expect(running.enabled).toBe(false);
    const span = trace.getTracer('t').startSpan('probe');
    expect(span.isRecording()).toBe(false);
    span.end();
    await withSpan('job', {}, () => {
      expect(traceLogFields()).toEqual({});
      return Promise.resolve();
    });
  });

  it('starts when an endpoint is set', async () => {
    // Nothing listens on this port; with no spans recorded, nothing is sent.
    running = await startTelemetry(
      { name: 'svc' },
      { APP_ENV: 'test', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:3255' },
    );
    expect(running.enabled).toBe(true);
    expect(trace.getTracer('t').startSpan('probe').isRecording()).toBe(true);
  });

  it('refuses a plain-http or credentialed endpoint when deployed, naming the key and never the value', async () => {
    for (const [endpoint, rule] of [
      ['http://otel.internal:4318', /https/],
      ['https://ingest:Sup3r-S3cret@otel.example.net', /OTEL_EXPORTER_OTLP_HEADERS/],
    ] as const) {
      const attempt = startTelemetry(
        { name: 'svc' },
        { APP_ENV: 'staging', OTEL_EXPORTER_OTLP_ENDPOINT: endpoint },
      );
      await expect(attempt).rejects.toThrow(EnvValidationError);
      await expect(attempt).rejects.toThrow(rule);
      await expect(attempt).rejects.toThrow(/OTEL_EXPORTER_OTLP_ENDPOINT/);
      await expect(attempt).rejects.not.toThrow(/Sup3r-S3cret|otel\.internal|otel\.example/);
    }
  });
});

describe('otlpSignalUrl', () => {
  it('joins the signal path onto the base, with or without a trailing slash or a path', () => {
    expect(otlpSignalUrl('http://127.0.0.1:4318', 'v1/traces')).toBe('http://127.0.0.1:4318/v1/traces');
    expect(otlpSignalUrl('https://c.example/otlp', 'v1/metrics')).toBe('https://c.example/otlp/v1/metrics');
    expect(otlpSignalUrl('https://c.example/otlp/', 'v1/traces')).toBe('https://c.example/otlp/v1/traces');
  });
});

describe('startTelemetry: an endpoint with a query string or fragment', () => {
  it('is refused in every environment', async () => {
    for (const APP_ENV of ['development', 'test', 'staging', 'production'])
      await expect(
        startTelemetry(
          { name: 'svc' },
          { APP_ENV, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://c.example/?api_key=k' },
        ),
      ).rejects.toThrow(/OTEL_EXPORTER_OTLP_ENDPOINT: must not have a query string or fragment/);
  });
});

describe('the SDK, with in-memory exporters', () => {
  it('scrubs a span before it leaves: attributes, status message and exception details', async () => {
    const t = startInMemoryTelemetry();
    running = t.telemetry;
    await withSpan('outbox.event', { 'ark.event_type': 'email.invitation' }, (span) => {
      span.setAttributes({
        'url.full': 'https://api.example/v1/reset?token=abc123',
        'client.address': '203.0.113.7',
        'user_agent.original': 'Mozilla/5.0',
        'db.statement': `SELECT 1 FROM users WHERE email = 'person@example.com'`,
        'app.request.body': '{"password":"hunter2"}',
      });
      span.addEvent('request.body', { body: '{"password":"hunter2"}' });
      return Promise.resolve();
    });
    await withSpan('consume', {}, () =>
      Promise.reject(new Error('mail to person@example.com bounced')),
    ).catch(() => undefined);

    const [event, failed] = t.spans();
    expect(event!.name).toBe('outbox.event');
    expect(event!.attributes).toEqual({
      'ark.event_type': 'email.invitation',
      'db.statement': 'SELECT ? FROM users WHERE email = ?',
    });
    expect(event!.events).toEqual([]);
    expect(failed!.status).toEqual({ code: SpanStatusCode.ERROR });
    expect(failed!.events.map((e) => [e.name, e.attributes])).toEqual([
      ['exception', { 'exception.type': 'Error' }],
    ]);
    const exported = JSON.stringify(t.spans().map((s) => [s.attributes, s.events, s.status]));
    for (const leak of ['abc123', '203.0.113.7', 'person@example.com', 'hunter2', 'Mozilla'])
      expect(exported).not.toContain(leak);
  });

  it('drops the host and port a client named from a server span, and keeps them on a client span', () => {
    const t = startInMemoryTelemetry();
    running = t.telemetry;
    const tracer = trace.getTracer('t');
    const hostile = {
      'server.address': 'evil.example\u0000<script>',
      'server.port': 4444,
      'net.host.name': 'evil',
    };
    tracer
      .startSpan('GET /v1/x', { kind: SpanKind.SERVER, attributes: { ...hostile, 'http.route': '/v1/x' } })
      .end();
    tracer
      .startSpan('GET', {
        kind: SpanKind.CLIENT,
        attributes: { 'server.address': 'upstream.example', 'server.port': 443 },
      })
      .end();
    const [server, client] = t.spans();
    expect(server!.attributes).toEqual({ 'http.route': '/v1/x' });
    expect(client!.attributes).toEqual({ 'server.address': 'upstream.example', 'server.port': 443 });
  });

  it('puts the active trace and span ids on a log line, and a root job starts its own trace', async () => {
    const t = startInMemoryTelemetry();
    running = t.telemetry;
    let outer: ReturnType<typeof traceLogFields> = {};
    let inner: ReturnType<typeof traceLogFields> = {};
    await withSpan('request', {}, async () => {
      outer = traceLogFields();
      await withSpan(
        'job',
        {},
        () => {
          inner = traceLogFields();
          return Promise.resolve();
        },
        { root: true },
      );
    });
    const [job, request] = t.spans();
    expect(outer).toEqual({
      trace_id: request!.spanContext().traceId,
      span_id: request!.spanContext().spanId,
    });
    expect(inner.trace_id).toBe(job!.spanContext().traceId);
    expect(inner.trace_id).not.toBe(outer.trace_id);
    expect(job!.parentSpanContext).toBeUndefined();
  });

  it('records the application metrics with allowlisted attributes only', async () => {
    // Used once before the SDK starts (a no-op then): the instruments must not stay no-ops after.
    appMetrics.alertRaised('manual');
    const t = startInMemoryTelemetry();
    running = t.telemetry;
    appMetrics.alertRaised('adverse_price');
    appMetrics.outboxEvent('email.invitation', 'published', 1.5);
    appMetrics.auditSealWritten();
    const exported = (await t.metrics()).flatMap((r) => r.scopeMetrics.flatMap((s) => s.metrics));
    const byName = new Map(exported.map((m) => [m.descriptor.name, m.dataPoints]));
    expect(byName.get('ark.alerts.raised')?.[0]).toMatchObject({
      value: 1,
      attributes: { 'ark.rule': 'adverse_price' },
    });
    expect(byName.get('ark.outbox.events')?.[0]).toMatchObject({
      value: 1,
      attributes: { 'ark.event_type': 'email.invitation', 'ark.outcome': 'published' },
    });
    expect(byName.get('ark.outbox.lag')?.[0]).toMatchObject({ value: { count: 1, sum: 1.5 } });
    expect(byName.get('ark.audit.seals')?.[0]).toMatchObject({ value: 1 });
  });
});
