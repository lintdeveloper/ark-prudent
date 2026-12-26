/**
 * Proof from the SERVER that a connection is encrypted (S1/session-21, Workstream G).
 *
 * The configuration rule (sslmode=verify-full, packages/validation/src/transport.ts) says what was
 * ASKED for. This asks PostgreSQL what it actually negotiated for this very connection, through
 * `pg_stat_ssl`, which every role may read for its own backend. A proxy, a driver default or a URL
 * parameter that silently downgrades the connection is caught here. Certificate and host-name
 * verification happen in the client and cannot be observed from the server; they are what
 * sslmode=verify-full requires of node-postgres.
 *
 * Two places use it, so that an unreachable database at boot does not turn into a crash loop (the
 * process stays live and reports not-ready, as before) while a plaintext connection is never
 * served over:
 *   - at boot, a connection the server reports as plaintext stops the process;
 *   - on every readiness probe, the same check decides whether the instance takes traffic.
 * Neither queries anything outside staging and production: local PostgreSQL runs without TLS on
 * loopback, and development must keep working without one.
 */
export type ConnectionSecurity = { ssl: boolean; version: string | null };

export type RawQuery = (sql: string) => Promise<unknown[]>;

export const CONNECTION_SECURITY_SQL = 'SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()';

export function isDeployedEnvironment(appEnv: string): boolean {
  return appEnv === 'staging' || appEnv === 'production';
}

export async function readConnectionSecurity(query: RawQuery): Promise<ConnectionSecurity> {
  const rows = (await query(CONNECTION_SECURITY_SQL)) as { ssl: boolean | null; version: string | null }[];
  const row = rows[0];
  return { ssl: row?.ssl === true, version: row?.version ?? null };
}

/** TLS versions below 1.2 are refused (NIST SP 800-52r2). */
const ACCEPTED_TLS = new Set(['TLSv1.2', 'TLSv1.3']);

/** Why this connection may not be used when deployed, or null. Never contains a URL. */
export function connectionSecurityIssue(found: ConnectionSecurity): string | null {
  if (found.ssl && ACCEPTED_TLS.has(found.version ?? '')) return null;
  return `not encrypted with TLS 1.2+ (ssl=${found.ssl}, version=${found.version ?? 'none'})`;
}

export type BootCheck =
  | { outcome: 'not_required' }
  | { outcome: 'verified'; found: ConnectionSecurity }
  | { outcome: 'unverified'; reason: string };

/**
 * At boot. Not deployed: nothing is queried. Deployed: a connection the server reports as plaintext
 * (or TLS below 1.2) throws, so the process never starts serving. A database that cannot be reached
 * returns `unverified`; the caller logs it, and readiness keeps the instance out of service until
 * the same check passes.
 */
export async function assertConnectionSecurity(
  query: RawQuery,
  appEnv: string,
  connectionName: string,
): Promise<BootCheck> {
  if (!isDeployedEnvironment(appEnv)) return { outcome: 'not_required' };
  let found: ConnectionSecurity;
  try {
    found = await readConnectionSecurity(query);
  } catch (error) {
    return { outcome: 'unverified', reason: error instanceof Error ? error.constructor.name : 'error' };
  }
  const issue = connectionSecurityIssue(found);
  if (issue)
    throw new Error(`${connectionName}: the database connection is ${issue}; refusing to start in ${appEnv}`);
  return { outcome: 'verified', found };
}
