# ADR-017: Observability

**Status:** Accepted — logs and correlation built in S1/session-1; OpenTelemetry traces and metrics built in S1/session-43 (ARK-41), exported only when a collector is configured; the telemetry backend still requires approval, so telemetry is off in every deployment
**Date:** 2026-12-24 · **Session:** S1/session-1 · **Amended:** S1/session-43

- **In place:**
  - pino JSON logs, correlation ids and redaction (S1/session-1);
  - OpenTelemetry in both backends (S1/session-43), in `packages/telemetry`. See below.
- **Requires approval:** the telemetry backend (where traces and metrics are kept, for how long,
  who can read them). Until it is approved, no deployment sets `OTEL_EXPORTER_OTLP_ENDPOINT`.

## Traces and metrics (S1/session-43, ARK-41)

- **Off unless configured.** With `OTEL_EXPORTER_OTLP_ENDPOINT` unset (or empty) nothing is
  loaded: no SDK, no exporter, no patched modules; span and metric calls are the API's no-ops.
  Set, both backends export over OTLP/HTTP (JSON) to `<endpoint>/v1/traces` and
  `<endpoint>/v1/metrics`. Staging and production refuse an endpoint that is not https or that
  carries credentials in the URL; a collector's key goes in `OTEL_EXPORTER_OTLP_HEADERS`.
- **Started before the application loads.** `main.ts` starts telemetry, then imports the
  application (`server.ts`, `run.ts`), because the instrumentations patch modules as they load.
  NestJS 12 is ESM and imports Express, so an ESM loader hook is registered too, limited to
  `express`, `pg` and `pg-pool`. The image's `CMD` is unchanged.
- **Traced:** inbound HTTP with its route template (health probes excluded), outbound HTTP and
  `fetch`, PostgreSQL queries inside a request or job (a query with no parent is not traced), and,
  by hand, the worker's relay (`outbox.relay.batch` › `outbox.event` › `outbox.consume`), the
  audit sealer, the rate-limit sweep, the market cycle and the API's per-tenant alert sweep.
- **Metrics:** `http.server.request.duration` and the pg client metrics from the
  instrumentations; ours are `ark.outbox.events` (by type and outcome), `ark.outbox.lag` (seconds
  from occurring to publication), `ark.alerts.raised` (by rule, counted after the commit) and
  `ark.audit.seals`.
- **What may leave the process is an allowlist** (`packages/telemetry/src/attributes.ts`),
  applied by the exporter to every span and by a view to every metric: method, route template,
  status, scheme, server host and port, database system, name and operation, and our own `ark.*`.
  No URL, query string, client address, user agent, header, body or database user. SQL keeps its
  placeholders and has every literal replaced with `?`; bind values are never recorded. Status
  messages are dropped, and exception events keep only the exception's type.
- **Logs join traces:** every pino line written while a span is active carries `trace_id` and
  `span_id`, beside the existing `correlationId`.
- **No propagation:** an inbound `traceparent` is ignored and outbound calls carry none, so a
  caller cannot choose our trace ids or switch sampling off. Every span is kept (always-on sampling).
- **Shutdown flushes:** SIGTERM drains the application, then flushes telemetry (at most 3 s),
  then exits 0.

**Deferred by design:** a collector or backend (needs approval); log export over OTLP (logs stay
on stdout); trace propagation to and from the portals; sampling; an outbox backlog gauge (the lag
histogram and outcome counter cover it without a polling query).
