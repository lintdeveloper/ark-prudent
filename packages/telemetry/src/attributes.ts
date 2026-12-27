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

/**
 * Attributes that, on a SERVER span, are read from the request's Host, X-Forwarded-Host or
 * Forwarded headers: a client chooses them, so they are dropped there (and from every metric, where
 * a client could also inflate cardinality). On a client span they name the upstream and are kept.
 */
export const CLIENT_CONTROLLED_ON_SERVER: ReadonlySet<string> = new Set([
  'server.address',
  'server.port',
  'net.host.name',
  'net.host.port',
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

/**
 * The allowed attributes only. A SQL statement is replaced by its sanitised form, or DROPPED when it
 * cannot be read cleanly (see sanitizeSql): a statement we cannot tokenise is never exported.
 */
export function scrubAttributes(attributes: Attributes, options: { server?: boolean } = {}): Attributes {
  const kept: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || !isAllowedAttribute(key)) continue;
    if (options.server && CLIENT_CONTROLLED_ON_SERVER.has(key)) continue;
    if (SQL_ATTRIBUTES.has(key)) {
      const sql = typeof value === 'string' ? sanitizeSql(value) : null;
      if (sql !== null) kept[key] = sql;
      continue;
    }
    kept[key] = value;
  }
  return kept;
}

const WORD = /[A-Za-z0-9_$]/;
const TAG = /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/;

/**
 * A SQL statement with every literal replaced by `?` and every comment removed, read with
 * PostgreSQL's lexical rules (standard_conforming_strings on, the default since 9.1):
 *
 * - `'…'` (and `B'…'`, `X'…'`, `N'…'`, `U&'…'`): only `''` escapes a quote; a backslash is an
 *   ordinary character, so `'C:\'` is a complete literal.
 * - `E'…'`: a backslash escapes the next character, and `''` still escapes a quote.
 * - `$$…$$` and `$tag$…$tag$`: dollar-quoted bodies. `$1` is a bind placeholder and is kept.
 * - `-- …` and `/* … *\/` (nested): removed, since a comment can quote anything.
 * - `"…"`: a quoted identifier, kept.
 * - numbers not part of an identifier or placeholder.
 *
 * Queries pass values as bind parameters (`$1`), which are never recorded (enhanced reporting is
 * off); this removes what a statement can still carry inline. It FAILS CLOSED: an unterminated
 * literal, identifier, dollar body or comment returns null, and the caller exports no statement.
 */
export function sanitizeSql(sql: string): string | null {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i]!;
    const prev = i > 0 ? sql[i - 1]! : '';
    // Line comment.
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? n : end;
      out += ' ';
      continue;
    }
    // Block comment, nested as PostgreSQL nests them.
    if (c === '/' && sql[i + 1] === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth > 0) return null;
      out += ' ';
      continue;
    }
    // Quoted identifier: kept as written.
    if (c === '"') {
      let j = i + 1;
      for (;;) {
        const k = sql.indexOf('"', j);
        if (k === -1) return null;
        if (sql[k + 1] === '"') j = k + 2;
        else {
          j = k + 1;
          break;
        }
      }
      out += sql.slice(i, j);
      i = j;
      continue;
    }
    // String literal, with an optional prefix (E, B, X, N, U&) that is not part of a longer word.
    const prefix = /^(?:[EeBbXxNn]|[Uu]&)'/.exec(sql.slice(i, i + 3));
    if (c === "'" || (prefix && !WORD.test(prev))) {
      const escapes = prefix !== null && (c === 'E' || c === 'e');
      let j = i + (prefix ? prefix[0].length : 1);
      for (;;) {
        if (j >= n) return null;
        const d = sql[j]!;
        if (escapes && d === '\\') j += 2;
        else if (d === "'" && sql[j + 1] === "'") j += 2;
        else if (d === "'") {
          j += 1;
          break;
        } else j += 1;
      }
      out += '?';
      i = j;
      continue;
    }
    // Dollar-quoted body; `$1` (a digit after $) is a placeholder, and `$` inside a word is part of it.
    if (c === '$' && !WORD.test(prev)) {
      const tag = TAG.exec(sql.slice(i));
      if (tag) {
        const end = sql.indexOf(tag[0], i + tag[0].length);
        if (end === -1) return null;
        out += '?';
        i = end + tag[0].length;
        continue;
      }
    }
    // A number that is not part of an identifier, a placeholder or a qualified name.
    if (/[0-9]/.test(c) && !WORD.test(prev) && prev !== '.') {
      const num = /^[0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?/.exec(sql.slice(i))!;
      out += '?';
      i += num[0].length;
      continue;
    }
    out += c;
    i++;
  }
  return out.slice(0, MAX_SQL_LENGTH);
}
