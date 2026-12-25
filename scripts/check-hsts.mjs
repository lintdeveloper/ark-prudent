#!/usr/bin/env node
// S1/session-21, Workstream I: is HSTS in force at a deployed edge?
//
// HSTS belongs where TLS terminates (the load balancer, CDN or reverse proxy in front of the API
// and portals), not in the application: only the terminator knows the connection was HTTPS, and a
// header the app adds behind a plain-HTTP hop is still correct only by accident. No edge exists
// yet (ADR-019 awaits a hosting decision), so this script is the acceptance test to run against
// the real one. It proves nothing until it is pointed at a deployed URL.
//
//   node scripts/check-hsts.mjs https://api.example.com [https://admin.example.com ...]
//       [--include-subdomains]    require includeSubDomains (only once EVERY subdomain is HTTPS)
//
// For each origin it checks, over HTTPS: a Strict-Transport-Security header, exactly one, with
// max-age of at least one year (31536000 s); and over plain HTTP: a permanent redirect (301/308)
// to the same host over https, which is what makes the first visit safe until the policy is cached.
// Exit 0 when every origin passes, 1 otherwise.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MIN_MAX_AGE = 31_536_000;

/** Parse a Strict-Transport-Security value (RFC 6797 §6.1). Returns null when malformed. */
export function parseHsts(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const directives = new Map();
  for (const part of value.split(';')) {
    const trimmed = part.trim();
    if (trimmed === '') continue;
    const [rawName, ...rest] = trimmed.split('=');
    const name = rawName.trim().toLowerCase();
    if (directives.has(name)) return null; // RFC 6797: a directive appears at most once
    const v = rest
      .join('=')
      .trim()
      .replace(/^"(.*)"$/, '$1');
    directives.set(name, rest.length > 0 ? v : true);
  }
  const maxAge = directives.get('max-age');
  if (typeof maxAge !== 'string' || !/^\d+$/.test(maxAge)) return null;
  return {
    maxAge: Number(maxAge),
    includeSubDomains: directives.has('includesubdomains'),
    preload: directives.has('preload'),
  };
}

/** Reasons the HTTPS response's headers fail the policy; empty when they pass. */
export function hstsIssues(headerValues, { requireSubdomains = false } = {}) {
  if (headerValues.length === 0) return ['no Strict-Transport-Security header over HTTPS'];
  if (headerValues.length > 1)
    return ['more than one Strict-Transport-Security header (browsers use only the first)'];
  const parsed = parseHsts(headerValues[0]);
  if (!parsed) return [`malformed Strict-Transport-Security: ${headerValues[0]}`];
  const issues = [];
  if (parsed.maxAge < MIN_MAX_AGE) issues.push(`max-age ${parsed.maxAge} is below ${MIN_MAX_AGE} (one year)`);
  if (requireSubdomains && !parsed.includeSubDomains) issues.push('includeSubDomains is required but absent');
  if (parsed.preload && !parsed.includeSubDomains)
    issues.push('preload without includeSubDomains is rejected by the preload list');
  return issues;
}

/** Reasons the plain-HTTP answer fails: it must permanently redirect to the same host over https. */
export function httpRedirectIssues(status, location, origin) {
  if (status !== 301 && status !== 308)
    return [`plain HTTP answered ${status}, not a permanent redirect (301/308)`];
  let target;
  try {
    target = new URL(location ?? '', origin);
  } catch {
    return [`plain HTTP redirects to an unparsable location: ${location}`];
  }
  if (target.protocol !== 'https:') return [`plain HTTP redirects to ${target.protocol}, not https:`];
  if (target.hostname !== new URL(origin).hostname)
    return [`plain HTTP redirects to another host: ${target.hostname}`];
  return [];
}

async function checkOrigin(origin, options) {
  const issues = [];
  const https = await fetch(origin, { redirect: 'manual' });
  const values = https.headers.get('strict-transport-security');
  // fetch joins repeated headers with ", "; a single HSTS value never contains a comma.
  issues.push(...hstsIssues(values === null ? [] : values.split(/,\s*/), options));
  const http = new URL(origin);
  http.protocol = 'http:';
  try {
    const plain = await fetch(http, { redirect: 'manual' });
    issues.push(...httpRedirectIssues(plain.status, plain.headers.get('location'), origin));
  } catch (error) {
    // Nothing listening on port 80 is also safe: there is no plain-HTTP page to be stripped.
    if (!/ECONNREFUSED/.test(String(error?.cause?.code ?? error))) issues.push(`plain HTTP failed: ${error}`);
  }
  return issues;
}

// Compared as real paths, so a symlinked or percent-encoded path cannot make this skip every check
// and exit 0 (S1/session-21 review).
const isMain =
  process.argv[1] !== undefined &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
if (isMain) {
  const args = process.argv.slice(2);
  const requireSubdomains = args.includes('--include-subdomains');
  const origins = args.filter((a) => !a.startsWith('--'));
  if (origins.length === 0 || origins.some((o) => !o.startsWith('https://'))) {
    console.error('usage: node scripts/check-hsts.mjs https://<origin> [...] [--include-subdomains]');
    process.exit(2);
  }
  let failed = false;
  for (const origin of origins) {
    const issues = await checkOrigin(origin, { requireSubdomains });
    console.log(
      `${issues.length === 0 ? 'ok  ' : 'FAIL'} ${origin}${issues.map((i) => `\n     - ${i}`).join('')}`,
    );
    failed ||= issues.length > 0;
  }
  process.exit(failed ? 1 : 0);
}
