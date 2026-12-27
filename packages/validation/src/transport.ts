/**
 * Transport rules for DEPLOYED environments (staging, production), shared by the API and the worker
 * so both refuse the same things before they start (S1/session-21, Workstream G). Each returns the
 * reason a value is refused, or null. A reason never repeats the value: these values hold passwords.
 */

/**
 * A PostgreSQL URL must ask for a TLS connection whose certificate AND host name are verified:
 * `sslmode=verify-full`. Read from the parsed URL, not searched for as a substring, so
 * `?application_name=sslmode=verify-full` or a value in the password does not satisfy it.
 * `require` and `verify-ca` are refused: `require` checks no certificate in libpq, and node-postgres
 * gives the modes different meanings across versions, so only the unambiguous mode is accepted.
 * `sslrootcert` may name the provider's CA bundle (and `sslcert`/`sslkey` a client certificate, which
 * adds to TLS rather than weakening it). `ssl=` and `uselibpqcompat=` are refused, because they change
 * what sslmode means, and so is a `host=` parameter: it overrides the URL's host and can name a Unix
 * socket, over which there is no TLS at all.
 */
export function deployedPostgresUrlIssue(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'is not a valid URL';
  }
  const params = parsed.searchParams;
  const modes = params.getAll('sslmode');
  if (modes.length !== 1 || modes[0] !== 'verify-full')
    return 'must set sslmode=verify-full (exactly once) in staging and production';
  if (params.has('ssl') || params.has('uselibpqcompat'))
    return 'must not override sslmode with ssl= or uselibpqcompat= in staging and production';
  if (params.has('host')) return 'must not override the host with host= in staging and production';
  return null;
}

/** An https URL, and nothing else. */
export function httpsUrlIssue(url: string): string | null {
  try {
    return new URL(url).protocol === 'https:' ? null : 'must be https in staging and production';
  } catch {
    return 'is not a valid URL';
  }
}

/**
 * Outgoing mail must be encrypted: `smtps://` (TLS from the first byte, port 465), or `smtp://` with
 * `requireTLS=true` (STARTTLS, refusing to continue in plain text when the server does not offer it).
 * Certificate checks stay on: any `tls.rejectUnauthorized`/`ignoreTLS`/`secure=false` override is
 * refused. Without these, nodemailer upgrades to TLS only when the server offers it, so a network
 * attacker who strips the offer reads every password-reset link in transit.
 */
export function deployedSmtpUrlIssue(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'is not a valid URL';
  }
  const lowerKeys = [...parsed.searchParams.keys()].map((k) => k.toLowerCase());
  if (lowerKeys.some((k) => k.includes('rejectunauthorized') || k === 'ignoretls' || k === 'secure'))
    return 'must not weaken TLS (rejectUnauthorized, ignoreTLS, secure) in staging and production';
  if (parsed.protocol === 'smtps:') return null;
  if (parsed.protocol === 'smtp:' && parsed.searchParams.get('requireTLS') === 'true') return null;
  return 'must be smtps:// or smtp:// with requireTLS=true in staging and production';
}

/**
 * An OTLP base URL, in any environment: no query string or fragment. The signal paths
 * (`/v1/traces`, `/v1/metrics`) are joined onto it, which a query or fragment would break, and a
 * query is where a key ends up when someone copies a collector's example URL.
 */
export function otlpEndpointIssue(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'is not a valid URL';
  }
  if (parsed.search || parsed.hash || url.includes('?') || url.includes('#'))
    return 'must not have a query string or fragment; put a key in OTEL_EXPORTER_OTLP_HEADERS';
  return null;
}

/**
 * Where traces and metrics are sent (OTLP over HTTP, ADR-017). Deployed, the telemetry leaves the
 * host, so it must be https; and it must not carry credentials in the URL, where every tool that
 * prints an endpoint would print them too: a collector's key goes in OTEL_EXPORTER_OTLP_HEADERS.
 */
export function deployedOtlpEndpointIssue(url: string): string | null {
  const shape = otlpEndpointIssue(url);
  if (shape) return shape;
  const parsed = new URL(url);
  if (parsed.username || parsed.password)
    return 'must not carry credentials; put them in OTEL_EXPORTER_OTLP_HEADERS';
  return httpsUrlIssue(url);
}
