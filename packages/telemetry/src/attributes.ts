import type { Attributes } from '@opentelemetry/api';

/**
 * The span and metric attributes that may leave the process (ARK-41, ADR-017). An ALLOWLIST, not a
 * denylist: instrumentations add attributes as their versions move (the full URL with its query
 * string, the client address, the user agent, the database user), and a denylist would let each new
 * one out until someone noticed. Anything not named here, or not under our own `ark.` prefix, is
 * dropped before export. Request and response bodies are never attributes in the first place.
 *
 * Both the stable HTTP/database semantic conventions and the older names are listed, because the
 * instrumentations emit one or the other depending on version and opt-in.
 */
export const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  // HTTP, server and client: method, route TEMPLATE (never the path), status, scheme, peer host.
  'http.request.method',
  'http.method',
  'http.response.status_code',
  'http.status_code',
  'http.route',
  'url.scheme',
  'http.scheme',
  'network.protocol.version',
  'http.flavor',
  'server.address',
  'server.port',
  'net.host.name',
  'net.host.port',
  'net.peer.name',
  'net.peer.port',
  'error.type',
  // Express: which kind of layer, and its route template.
  'express.type',
  'express.name',
  // PostgreSQL. The statement is kept, with its literals replaced (sanitizeSql).
  'db.system',
  'db.system.name',
  'db.name',
  'db.namespace',
  'db.operation',
  'db.operation.name',
  'db.collection.name',
  'db.statement',
  'db.query.text',
]);

/** Attributes we set ourselves (event types, counts, outcomes): never a value a person typed. */
export const OWN_ATTRIBUTE_PREFIX = 'ark.';

/** The attributes our own metrics use; the metric allowlist is the span one plus these. */
export const OWN_METRIC_ATTRIBUTES = ['ark.event_type', 'ark.outcome', 'ark.rule'] as const;

const SQL_ATTRIBUTES = new Set(['db.statement', 'db.query.text']);
export const MAX_SQL_LENGTH = 2_048;

export function isAllowedAttribute(key: string): boolean {
  return ALLOWED_ATTRIBUTES.has(key) || key.startsWith(OWN_ATTRIBUTE_PREFIX);
}

/** The allowed attributes only, with any SQL statement stripped of its literals. */
export function scrubAttributes(attributes: Attributes): Attributes {
  const kept: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || !isAllowedAttribute(key)) continue;
    kept[key] = SQL_ATTRIBUTES.has(key) && typeof value === 'string' ? sanitizeSql(value) : value;
  }
  return kept;
}

/**
 * A SQL statement with every literal replaced by `?`. Queries pass their values as bind parameters
 * (`$1`), which the pg instrumentation does not record (enhanced reporting is off); this removes
 * what a statement can still carry inline: quoted strings (`'…'`, `E'…'`, dollar-quoted bodies) and
 * numbers. A backslash is read as an escape everywhere, which can only widen what is replaced.
 * Placeholders (`$1`), identifiers (`v1`, `"users"`) and casts (`::int`) are kept.
 */
export function sanitizeSql(sql: string): string {
  return sql
    .replace(/\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$/g, '?')
    .replace(/(?:\b[EeBbXxNnUu]&?)?'(?:[^'\\]|''|\\[\s\S])*'/g, '?')
    .replace(/(?<![\w$."])\d+(?:\.\d+)?(?:[eE][-+]?\d+)?\b/g, '?')
    .slice(0, MAX_SQL_LENGTH);
}
