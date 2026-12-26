#!/usr/bin/env node
// Dependency vulnerability gate (S1/session-37, ARK-42, ADR-040).
//
//   pnpm deps:audit            run `pnpm audit` over the whole lockfile and apply the policy
//
// Policy: a HIGH or CRITICAL advisory fails, in production and development dependencies alike
// (build and test tooling runs in CI with the repository's credentials). MODERATE and LOW are
// listed, not failed. An advisory that cannot be fixed yet may be accepted in
// security/audit-allowlist.json, by GHSA id, with a reason and an expiry; an expired entry fails,
// and so does an entry that no longer matches any advisory, so the list can only shrink.
//
// If the audit cannot run (no network, registry error) this FAILS (exit 2): a scanner that passes
// when it did not scan is worse than none.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FAILING = new Set(['high', 'critical']);
const GHSA = /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Apply the policy to a `pnpm audit --json` report.
 * @param {{advisories?: Record<string, any>}} report
 * @param {{id: string, reason: string, expires: string}[]} allowlist
 * @param {string} today YYYY-MM-DD
 * @returns {{failures: string[], warnings: string[], accepted: string[]}}
 */
export function evaluateAudit(report, allowlist, today) {
  const failures = [];
  const warnings = [];
  const accepted = [];
  if (
    !report ||
    typeof report !== 'object' ||
    typeof report.advisories !== 'object' ||
    report.advisories === null
  )
    return {
      failures: ['the audit report has no advisories object: the scan did not run'],
      warnings,
      accepted,
    };

  const allowed = new Map();
  for (const [i, e] of (Array.isArray(allowlist) ? allowlist : [null]).entries()) {
    if (!e || !GHSA.test(e.id ?? '') || !(e.reason ?? '').trim() || !DATE.test(e.expires ?? '')) {
      failures.push(`allowlist entry ${i} needs a GHSA id, a reason and an expires date (YYYY-MM-DD)`);
      continue;
    }
    if (e.expires < today)
      failures.push(`allowlist entry ${e.id} expired on ${e.expires}: fix it or renew it with a reason`);
    else allowed.set(e.id, e);
  }

  const seen = new Set();
  for (const a of Object.values(report.advisories)) {
    const id = a.github_advisory_id ?? `npm-${a.id}`;
    seen.add(id);
    const versions = [...new Set((a.findings ?? []).map((f) => f.version))].join(', ');
    const path = a.findings?.[0]?.paths?.[0] ?? '';
    const line = `${a.severity.toUpperCase()} ${id} ${a.module_name}@${versions} (fixed in ${a.patched_versions}): ${a.title} [${path}]`;
    if (!FAILING.has(a.severity)) warnings.push(line);
    else if (allowed.has(id))
      accepted.push(`${line} — accepted until ${allowed.get(id).expires}: ${allowed.get(id).reason}`);
    else failures.push(line);
  }
  for (const id of allowed.keys())
    if (!seen.has(id)) failures.push(`allowlist entry ${id} matches no current advisory: remove it`);
  return { failures, warnings, accepted };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const allowlist = JSON.parse(readFileSync(join(root, 'security/audit-allowlist.json'), 'utf8'));
  let stdout;
  try {
    stdout = execFileSync('pnpm', ['audit', '--json'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      // pnpm retries an unreachable registry for minutes before giving up; fail sooner.
      timeout: Number(process.env.DEPS_AUDIT_TIMEOUT_MS ?? 180_000),
    });
  } catch (err) {
    // pnpm audit exits non-zero when it FINDS something; the report is still on stdout.
    stdout = err.stdout ?? '';
    if (!stdout.trim()) {
      console.error(
        `deps:audit: pnpm audit did not run: ${String(err.stderr || err.message)
          .trim()
          .slice(0, 500)}`,
      );
      process.exit(2);
    }
  }
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    console.error(`deps:audit: pnpm audit returned something other than JSON: ${stdout.slice(0, 300)}`);
    process.exit(2);
  }
  if (typeof report?.advisories !== 'object' || report.advisories === null) {
    console.error(
      `deps:audit: pnpm audit did not scan: ${JSON.stringify(report?.error ?? report).slice(0, 300)}`,
    );
    process.exit(2);
  }
  const today = new Date().toISOString().slice(0, 10);
  const { failures, warnings, accepted } = evaluateAudit(report, allowlist, today);
  const total = report.metadata?.totalDependencies ?? '?';
  for (const w of warnings) console.log(`  warn  ${w}`);
  for (const a of accepted) console.log(`  ok    ${a}`);
  for (const f of failures) console.log(`  FAIL  ${f}`);
  if (failures.length) {
    console.error(`deps:audit: ${failures.length} failing finding(s) across ${total} dependencies.`);
    process.exit(1);
  }
  console.log(
    `deps:audit: no high or critical advisories across ${total} dependencies (${warnings.length} lower, ${accepted.length} accepted).`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
