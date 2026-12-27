import { randomUUID } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabaseClient,
  enqueueOutboxEvent,
  sampleTransactionId,
  sampleUserEmail,
  seedSampleData,
  tenantScope,
  withTenantTx,
} from '@ark-prudent/database';
import { type Started, httpOk, startProcess, waitFor } from './processes';
import { RUN_PASSWORD, apiClient, runPasswordHash } from './session';

/**
 * OpenTelemetry (ARK-41, ADR-017), end to end: the BUILT API and worker, pointed at a tiny OTLP/HTTP
 * receiver this test runs, export traces and metrics; a request's server span carries its route and
 * status, its log line carries the span's trace id, and nothing personal or secret leaves the
 * process. Telemetry is exported on SIGTERM, so stopping the process also proves the final flush.
 */
const API_PORT = 3250;
const COLLECTOR_PORT = 3251;
const API = `http://127.0.0.1:${API_PORT}`;
const COLLECTOR = `http://127.0.0.1:${COLLECTOR_PORT}`;
const COLLECTOR_KEY = `collector-${randomUUID()}`;
const QUERY_SECRET = `query-${randomUUID()}`;
const ALERT_DETAIL = `Seen by ${randomUUID()} on the site visit`;
const CORRELATION_ID = `e2e-otel-${randomUUID().slice(0, 8)}`;
/** A host a client names in its headers: never an exported attribute. */
const HOSTILE_HOST = `evil-${randomUUID().slice(0, 8)}.example`;

/** A GET with headers fetch will not send (Host), answered with its status. */
const rawGet = (path: string, headers: Record<string, string>) =>
  new Promise<number>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: API_PORT, path, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end();
  });

type Value = { stringValue?: string; intValue?: string | number; doubleValue?: number; boolValue?: boolean };
type KeyValue = { key: string; value: Value };
type OtlpSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  attributes?: KeyValue[];
  events?: { name: string; attributes?: KeyValue[] }[];
  status?: { code?: number; message?: string };
};
type Received = { path: string; authorization: string | undefined; body: string };

/** OTLP JSON attributes as a plain record. */
const attrs = (list: KeyValue[] = []) =>
  Object.fromEntries(
    list.map(({ key, value }) => [
      key,
      value.stringValue ??
        (value.intValue !== undefined ? Number(value.intValue) : undefined) ??
        value.doubleValue ??
        value.boolValue,
    ]),
  );

/** Every span a service exported, with its resource's service.name. */
function spansOf(received: Received[], service: string) {
  return received
    .filter((r) => r.path === '/v1/traces')
    .flatMap(
      (r) =>
        (
          JSON.parse(r.body) as {
            resourceSpans: { resource: { attributes: KeyValue[] }; scopeSpans: { spans: OtlpSpan[] }[] }[];
          }
        ).resourceSpans,
    )
    .filter((rs) => attrs(rs.resource.attributes)['service.name'] === service)
    .flatMap((rs) => rs.scopeSpans.flatMap((s) => s.spans))
    .map((s) => ({ ...s, attributes: attrs(s.attributes) }));
}

/** Every metric data point a service exported, by metric name. */
function metricsOf(received: Received[], service: string) {
  type Point = {
    attributes?: KeyValue[];
    asInt?: string | number;
    asDouble?: number;
    count?: string | number;
  };
  type Metric = { name: string; sum?: { dataPoints: Point[] }; histogram?: { dataPoints: Point[] } };
  const points = new Map<string, { attributes: Record<string, unknown>; value: number }[]>();
  for (const r of received.filter((x) => x.path === '/v1/metrics'))
    for (const rm of (
      JSON.parse(r.body) as {
        resourceMetrics: { resource: { attributes: KeyValue[] }; scopeMetrics: { metrics: Metric[] }[] }[];
      }
    ).resourceMetrics) {
      if (attrs(rm.resource.attributes)['service.name'] !== service) continue;
      for (const m of rm.scopeMetrics.flatMap((s) => s.metrics))
        points.set(
          m.name,
          (m.sum?.dataPoints ?? m.histogram?.dataPoints ?? []).map((p) => ({
            attributes: attrs(p.attributes),
            value: Number(p.asInt ?? p.asDouble ?? p.count),
          })),
        );
    }
  return points;
}

/** Attribute keys that would carry a URL's query, a client's identity or a credential. */
const FORBIDDEN_KEYS = [
  'url.full',
  'url.query',
  'url.path',
  'http.url',
  'http.target',
  'client.address',
  'http.client_ip',
  'net.peer.ip',
  'network.peer.address',
  'user_agent.original',
  'http.user_agent',
  'db.user',
  'db.connection_string',
];

const owner = createDatabaseClient({
  connectionString: process.env.MIGRATION_DATABASE_URL!,
  applicationName: 'e2e-owner',
});
const appDb = createDatabaseClient({
  connectionString: process.env.DATABASE_URL!,
  applicationName: 'e2e-app',
});
const T = randomUUID();
const received: Received[] = [];
let collector: Server;
let api: Started;
const client = apiClient(API);

beforeAll(async () => {
  collector = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      received.push({ path: req.url ?? '', authorization: req.headers.authorization, body });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((resolve) => collector.listen(COLLECTOR_PORT, '127.0.0.1', resolve));
  await seedSampleData(owner, T, `e2e-otel-${T.slice(0, 8)}`, { passwordHash: await runPasswordHash() });
});
afterAll(async () => {
  if (api) await api.stop();
  await new Promise((resolve) => collector.close(resolve));
  await Promise.all([owner.$disconnect(), appDb.$disconnect()]);
});

describe('telemetry from the built API', () => {
  const transaction = () => sampleTransactionId(T, 'TX-HORIZON-SOYBEANS');

  it('exports a server span per request, with its route and status, joined to its log line', async () => {
    api = startProcess('apps/prudent-platform/dist/main.js', {
      APP_ENV: 'test',
      LOG_LEVEL: 'info',
      PORT: String(API_PORT),
      DATABASE_URL: process.env.DATABASE_URL,
      AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL,
      AUTH_SECRET: 'e2e-otel-secret-0123456789abcdefghijklmnopqrst',
      AUTH_RATE_LIMIT_PER_IP: '10000',
      ALERT_SWEEP_INTERVAL_SECONDS: '0',
      OTEL_EXPORTER_OTLP_ENDPOINT: COLLECTOR,
      // The collector's key: sent as a header, never put in the URL (and never in a span).
      OTEL_EXPORTER_OTLP_HEADERS: `authorization=Bearer ${COLLECTOR_KEY}`,
    });
    await waitFor(httpOk(`${API}/health/live`), 'API');

    const read = await client.as(T, 'prudent-analyst', `/v1/transactions/${transaction()}`, {
      headers: { 'x-request-id': CORRELATION_ID },
    });
    expect(read.status).toBe(200);
    const raised = await client.as(T, 'prudent-analyst', `/v1/transactions/${transaction()}/alerts`, {
      method: 'POST',
      body: JSON.stringify({ title: 'Roof damaged', detail: ALERT_DETAIL, severity: 'high' }),
    });
    expect(raised.status).toBe(201);
    expect((await fetch(`${API}/v1/no-such-route?token=${QUERY_SECRET}`)).status).toBe(404);
    expect(
      await rawGet('/v1/no-such-route', {
        host: `${HOSTILE_HOST}:4444`,
        'x-forwarded-host': HOSTILE_HOST,
        forwarded: `host=${HOSTILE_HOST}`,
      }),
    ).toBe(404);

    // SIGTERM: drain, flush the buffered telemetry, exit 0.
    expect(await api.stop()).toBe(0);
    expect(received.length).toBeGreaterThan(0);
    expect(new Set(received.map((r) => r.authorization))).toEqual(new Set([`Bearer ${COLLECTOR_KEY}`]));

    const spans = spansOf(received, 'prudent-platform');
    const server = spans.find(
      (s) =>
        s.kind === 2 &&
        s.attributes['http.route'] === '/v1/transactions/:id' &&
        s.attributes['http.request.method'] === 'GET',
    );
    expect(server, 'a server span for GET /v1/transactions/:id').toBeDefined();
    expect(server!.name).toBe('GET /v1/transactions/:id');
    expect(server!.attributes['http.response.status_code']).toBe(200);

    // The request's own queries are in its trace, as children, with placeholders and no values.
    const queries = spans.filter(
      (s) => s.traceId === server!.traceId && typeof s.attributes['db.query.text'] === 'string',
    );
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.some((q) => String(q.attributes['db.query.text']).includes('$1'))).toBe(true);

    // The completed-request log line carries the same trace id, and keeps its correlation id.
    const line = api
      .output()
      .split('\n')
      .filter((l) => l.startsWith('{'))
      .map(
        (l) =>
          JSON.parse(l) as {
            msg?: string;
            trace_id?: string;
            span_id?: string;
            correlationId?: string;
            req?: { url?: string };
          },
      )
      .find((l) => l.msg === 'request completed' && l.req?.url === `/v1/transactions/${transaction()}`);
    expect(line).toMatchObject({ trace_id: server!.traceId, correlationId: CORRELATION_ID });
    expect(line!.span_id).toMatch(/^[0-9a-f]{16}$/);
  });

  it('lets nothing personal or secret out: no bodies, passwords, tokens, query strings or addresses', () => {
    const everything = received.map((r) => r.body).join('\n');
    const email = sampleUserEmail(T, 'prudent-analyst');
    for (const [what, value] of [
      ['the password', RUN_PASSWORD],
      ['the sign-in email', email],
      ['the alert text from a request body', ALERT_DETAIL],
      ['a query-string token', QUERY_SECRET],
      ['the collector key', COLLECTOR_KEY],
      ['a host the client named in Host, X-Forwarded-Host or Forwarded', HOSTILE_HOST],
      ['the tenant id, a bind parameter of every query', T],
    ] as const)
      expect(everything.includes(value), `${what} reached the collector`).toBe(false);
    for (const span of spansOf(received, 'prudent-platform')) {
      for (const key of FORBIDDEN_KEYS)
        expect(span.attributes, `${span.name} carries ${key}`).not.toHaveProperty(key);
      expect(Object.keys(span.attributes).filter((k) => k.startsWith('http.request.header.'))).toEqual([]);
      expect(span.status?.message ?? '').toBe('');
      if (span.kind === 2)
        for (const key of ['server.address', 'server.port'])
          expect(span.attributes, `server span ${span.name} carries ${key}`).not.toHaveProperty(key);
    }
  });

  it('exports the request-duration histogram and counts the alert raised', () => {
    const metrics = metricsOf(received, 'prudent-platform');
    const duration = metrics.get('http.server.request.duration') ?? [];
    expect(duration.some((p) => p.attributes['http.route'] === '/v1/transactions/:id')).toBe(true);
    expect(metrics.get('ark.alerts.raised')).toEqual([{ attributes: { 'ark.rule': 'manual' }, value: 1 }]);
  });
});

describe('telemetry from the built worker', () => {
  it('traces the relay of an event and counts it published', async () => {
    const eventId = randomUUID();
    await withTenantTx(appDb, tenantScope(T), (tx) =>
      enqueueOutboxEvent(tx, {
        id: eventId,
        type: 'e2e.otel_ping',
        schemaVersion: 1,
        tenantId: T,
        occurredAt: new Date().toISOString(),
        correlationId: 'e2e-otel',
        payload: {},
      }),
    );
    received.length = 0;
    const worker = startProcess('apps/prudent-worker/dist/main.js', {
      APP_ENV: 'test',
      LOG_LEVEL: 'info',
      DATABASE_URL: process.env.WORKER_DATABASE_URL,
      OUTBOX_POLL_INTERVAL_MS: '200',
      MARKET_DATA_MODE: 'off',
      RATE_LIMIT_SWEEP_INTERVAL_MS: '0',
      AUDIT_SEAL_INTERVAL_MS: '0',
      WORKER_ID: 'e2e-otel-worker',
      WORKER_HEARTBEAT_FILE: `/tmp/prudent-worker-otel-${eventId}.heartbeat`,
      OTEL_EXPORTER_OTLP_ENDPOINT: COLLECTOR,
    });
    try {
      await waitFor(async () => {
        const [row] = await owner.$queryRaw<
          { status: string }[]
        >`SELECT status FROM outbox_events WHERE id = ${eventId}::uuid`;
        return row?.status === 'published';
      }, 'the worker to publish the event');
    } finally {
      expect(await worker.stop('SIGTERM')).toBe(0);
    }

    const spans = spansOf(received, 'prudent-worker');
    const event = spans.find((s) => s.name === 'outbox.event' && s.attributes['ark.event_id'] === eventId);
    expect(event?.attributes).toMatchObject({
      'ark.event_type': 'e2e.otel_ping',
      'ark.outcome': 'published',
    });
    const batch = spans.find((s) => s.spanId === event!.parentSpanId);
    expect(batch?.name).toBe('outbox.relay.batch');
    // Marking it published is a query inside the event's span.
    expect(
      spans.some(
        (s) => s.parentSpanId === event!.spanId && typeof s.attributes['db.query.text'] === 'string',
      ),
    ).toBe(true);
    // The worker's log lines for the cycle carry the trace.
    const unrouted = worker
      .output()
      .split('\n')
      .filter((l) => l.includes('outbox.event.unrouted') && l.includes(eventId))
      .map((l) => JSON.parse(l) as { trace_id?: string; span_id?: string });
    expect(unrouted[0]).toMatchObject({ trace_id: event!.traceId, span_id: event!.spanId });

    const published = metricsOf(received, 'prudent-worker').get('ark.outbox.events') ?? [];
    expect(published).toContainEqual({
      attributes: { 'ark.event_type': 'e2e.otel_ping', 'ark.outcome': 'published' },
      value: 1,
    });
  });
});
