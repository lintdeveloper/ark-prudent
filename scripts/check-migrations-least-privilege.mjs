#!/usr/bin/env node
// S1/session-21, Workstream H: every migration applies under a NON-superuser owner, and the result
// has the ownership and privileges the security model assumes.
//
// Locally and in CI the schema owner (prudent_owner) is the container's superuser, so "migrations
// apply" proved nothing about a managed host, where the deploying role is never a superuser. This
// script separates the two kinds of work:
//
//   BOOTSTRAP (privileged, once per database; infrastructure code when deployed):
//     - the runtime roles prudent_app, prudent_worker, prudent_auth exist (cluster-wide);
//     - a deployer role: LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOBYPASSRLS;
//     - a database OWNED by the deployer (so it owns the public schema and may create the
//       trusted extension pg_trgm), with CREATE on public revoked from PUBLIC.
//   MIGRATIONS (unprivileged): `prisma migrate deploy` connected as the deployer.
//
// Then, in that database, it checks what the security model depends on:
//   - every table, sequence, view and function in public is owned by the deployer, so no object
//     carries superuser rights, and every SECURITY DEFINER function runs as a non-superuser that
//     cannot bypass RLS (it reads its own tables as their owner, which no table FORCEs away);
//   - RLS is enabled where the main database has it, and the triggers exist;
//   - the runtime roles keep exactly their privileges: prudent_app is refused the auth tables and
//     sees no tenant row outside a tenant transaction; prudent_auth reads the auth tables.
// The throwaway database and role are dropped afterwards, whatever happened.
//
// Usage: node scripts/check-migrations-least-privilege.mjs   (reads .env: MIGRATION_DATABASE_URL
// for the bootstrap connection, DATABASE_URL / AUTH_DATABASE_URL for the runtime-role checks).
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
loadDotenv(join(root, '.env'));

const bootstrapUrl = required('MIGRATION_DATABASE_URL');
const appUrl = required('DATABASE_URL');
const authUrl = required('AUTH_DATABASE_URL');
const workerUrl = required('WORKER_DATABASE_URL');

const suffix = randomBytes(4).toString('hex');
const deployer = `prudent_deployer_check_${suffix}`;
const database = `ark_prudent_privcheck_${suffix}`;
const deployerPassword = randomBytes(18).toString('base64url');

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

let created = false;
try {
  console.log('bootstrap (privileged connection):');
  const who = psql(
    bootstrapUrl,
    `SELECT rolsuper OR (rolcreaterole AND rolcreatedb) FROM pg_roles WHERE rolname = current_user`,
  );
  if (who !== 't') throw new Error('the bootstrap connection must be able to create a role and a database');
  for (const role of ['prudent_app', 'prudent_worker', 'prudent_auth'])
    if (psql(bootstrapUrl, `SELECT count(*) FROM pg_roles WHERE rolname = '${role}'`) !== '1')
      throw new Error(
        `runtime role ${role} does not exist: create it first (infrastructure/docker/postgres/init-roles.sh)`,
      );
  psql(
    bootstrapUrl,
    `CREATE ROLE ${deployer} LOGIN PASSWORD '${deployerPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION`,
  );
  psql(bootstrapUrl, `CREATE DATABASE ${database} OWNER ${deployer}`);
  created = true;
  const dbBootstrap = withDatabase(bootstrapUrl, database);
  psql(dbBootstrap, 'REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  console.log(`  created ${deployer} (no superuser, createdb, createrole, bypassrls) owning ${database}`);

  console.log('migrations (as the deployer):');
  const deployerUrl = withCredentials(withDatabase(bootstrapUrl, database), deployer, deployerPassword);
  const migrate = spawnSync(
    'pnpm',
    ['--filter', '@ark-prudent/database', 'exec', 'prisma', 'migrate', 'deploy'],
    {
      cwd: root,
      env: { ...process.env, MIGRATION_DATABASE_URL: deployerUrl },
      encoding: 'utf8',
    },
  );
  const migrateOut = `${migrate.stdout}${migrate.stderr}`;
  check(migrate.status === 0, 'prisma migrate deploy succeeds as a non-superuser');
  if (migrate.status !== 0) {
    console.log(redact(migrateOut, deployerPassword).split('\n').slice(-25).join('\n'));
    throw new Error('migrations failed under the non-superuser deployer');
  }
  const applied = Number(
    psql(dbBootstrap, 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL'),
  );
  const onDisk = Number(
    execFileSync('sh', ['-c', `ls -d ${join(root, 'packages/database/prisma/migrations')}/*/ | wc -l`], {
      encoding: 'utf8',
    }).trim(),
  );
  check(applied === onDisk && applied > 0, `all ${onDisk} migrations applied (${applied})`);

  console.log('ownership and privileges:');
  const deployerFlags = psql(
    dbBootstrap,
    `SELECT rolsuper::text || rolbypassrls::text FROM pg_roles WHERE rolname = '${deployer}'`,
  );
  check(deployerFlags === 'falsefalse', 'the deployer is neither superuser nor BYPASSRLS after migrating');
  const foreignOwned = psql(
    dbBootstrap,
    `SELECT string_agg(c.relname || ':' || pg_get_userbyid(c.relowner), ', ') FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','S','v','m','i')
        AND pg_get_userbyid(c.relowner) <> '${deployer}'`,
  );
  check(
    foreignOwned === '',
    `every relation in public is owned by the deployer${foreignOwned ? `: ${foreignOwned}` : ''}`,
  );
  // Members of a TRUSTED extension installed by a non-superuser are owned by the bootstrap
  // superuser: PostgreSQL does that on purpose (CREATE EXTENSION, "trusted"). They are plain C
  // functions; the rule is that none is SECURITY DEFINER and the extension is one we chose.
  const isExtensionMember = `EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
                                       AND d.objid = p.oid AND d.deptype = 'e')`;
  const foreignFns = psql(
    dbBootstrap,
    `SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner), ', ') FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND pg_get_userbyid(p.proowner) <> '${deployer}'
        AND NOT ${isExtensionMember}`,
  );
  check(
    foreignFns === '',
    `every function of ours in public is owned by the deployer${foreignFns ? `: ${foreignFns}` : ''}`,
  );
  const extensions = psql(
    dbBootstrap,
    `SELECT string_agg(extname || ':' || pg_get_userbyid(extowner), ',' ORDER BY extname) FROM pg_extension WHERE extname <> 'plpgsql'`,
  );
  check(
    extensions === `pg_trgm:${deployer}`,
    `the only extension is pg_trgm, installed by the deployer (${extensions})`,
  );
  const definerMembers = psql(
    dbBootstrap,
    `SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND ${isExtensionMember}`,
  );
  check(definerMembers === '0', 'no extension function is SECURITY DEFINER');
  const definers = Number(
    psql(
      dbBootstrap,
      `SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosecdef`,
    ),
  );
  const superDefiners = psql(
    dbBootstrap,
    `SELECT count(*) FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
      WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND (r.rolsuper OR r.rolbypassrls)`,
  );
  check(
    definers > 5 && superDefiners === '0',
    `${definers} SECURITY DEFINER functions, none owned by a superuser or BYPASSRLS role`,
  );
  const forced = psql(
    dbBootstrap,
    `SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relforcerowsecurity`,
  );
  check(forced === '0', 'no table FORCEs RLS on its owner (the definer functions read as the owner)');
  const rls = (url) =>
    psql(
      url,
      `SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p') AND relrowsecurity`,
    );
  const triggers = (url) =>
    psql(
      url,
      `SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal`,
    );
  check(
    rls(dbBootstrap) === rls(bootstrapUrl),
    `RLS enabled on the same ${rls(bootstrapUrl)} tables as the main database`,
  );
  check(
    triggers(dbBootstrap) === triggers(bootstrapUrl),
    `the same ${triggers(bootstrapUrl)} triggers as the main database`,
  );

  console.log('runtime roles in the new database:');
  const appHere = withDatabase(appUrl, database);
  const workerHere = withDatabase(workerUrl, database);
  const authHere = withDatabase(authUrl, database);
  // Rows first, written by the deployer (the owner; no table FORCEs RLS), so that "sees nothing"
  // below means the policy hid a row that EXISTS, not that the table was empty.
  psql(
    deployerUrl,
    `WITH t AS (INSERT INTO tenants (id, name) VALUES (gen_random_uuid(), 'privilege check') RETURNING id)
     INSERT INTO auth_user (id, tenant_id, name, email) SELECT gen_random_uuid(), id, 'privilege check', 'check@privilege.invalid' FROM t;`,
  );
  check(psql(deployerUrl, 'SELECT count(*) FROM tenants') === '1', 'the seeded tenant exists (owner view)');
  check(
    psql(appHere, 'SELECT count(*) FROM tenants') === '0',
    'prudent_app sees no tenant row outside a tenant transaction, though one exists',
  );
  for (const table of ['auth_user', 'auth_account', 'auth_session', 'auth_verification']) {
    check(refused(appHere, `SELECT 1 FROM ${table} LIMIT 1`), `prudent_app is refused SELECT on ${table}`);
    check(refused(appHere, `DELETE FROM ${table}`), `prudent_app is refused DELETE on ${table}`);
    check(
      refused(workerHere, `SELECT 1 FROM ${table} LIMIT 1`),
      `prudent_worker is refused SELECT on ${table}`,
    );
  }
  check(
    refused(
      appHere,
      `INSERT INTO auth_user (id, tenant_id, name, email)
                      VALUES (gen_random_uuid(), gen_random_uuid(), 'x', 'x@privilege.invalid')`,
    ),
    'prudent_app is refused INSERT on auth_user',
  );
  check(
    psql(authHere, 'SELECT count(*) FROM auth_user') === '1',
    'prudent_auth reads the authentication tables',
  );
  check(refused(authHere, 'SELECT 1 FROM users LIMIT 1'), 'prudent_auth is refused the business tables');
  const publicDefiners = psql(
    deployerUrl,
    `SELECT coalesce(string_agg(p.proname, ', '), '') FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
        AND has_function_privilege('public', p.oid, 'EXECUTE')`,
  );
  check(
    publicDefiners === '',
    `no SECURITY DEFINER function is executable by PUBLIC${publicDefiners ? `: ${publicDefiners}` : ''}`,
  );
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
  console.error(`error: ${redact(failures.at(-1), deployerPassword)}`);
} finally {
  if (created) psql(bootstrapUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`, { allowFailure: true });
  psql(bootstrapUrl, `DROP ROLE IF EXISTS ${deployer}`, { allowFailure: true });
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nMigrations apply under a non-superuser owner, and the result has the intended privileges.');

function psql(url, sql, { allowFailure = false } = {}) {
  const r = spawnSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-A', '-t', '-c', sql], {
    encoding: 'utf8',
  });
  if (r.status !== 0 && !allowFailure)
    throw new Error(`psql failed: ${redact(r.stderr.trim(), deployerPassword)}`);
  return r.stdout.trim();
}
function refused(url, sql) {
  const r = spawnSync('psql', [url, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-A', '-t', '-c', sql], {
    encoding: 'utf8',
  });
  return r.status !== 0 && /permission denied/.test(r.stderr);
}
function withDatabase(url, db) {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}
function withCredentials(url, user, password) {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}
function required(key) {
  const v = process.env[key];
  if (!v) {
    console.error(`${key} is not set (see .env.example)`);
    process.exit(2);
  }
  return v;
}
function redact(text, secret) {
  return String(text).replaceAll(secret, '***');
}
function loadDotenv(path) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
