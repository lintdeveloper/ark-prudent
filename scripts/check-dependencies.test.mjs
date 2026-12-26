// node --test — the policy check-dependencies.mjs applies to `pnpm audit --json` (ARK-42).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateAudit } from './check-dependencies.mjs';

const advisory = (severity, id = 'GHSA-7589-6fvf-x4pw', module_name = 'effect') => ({
  id: 1,
  github_advisory_id: id,
  module_name,
  severity,
  title: 'A problem',
  patched_versions: '>=3.22.1',
  findings: [{ version: '3.20.0', paths: ['apps__prudent-platform>prisma>effect'] }],
});
const report = (...advisories) => ({
  advisories: Object.fromEntries(advisories.map((a, i) => [String(i), a])),
  metadata: {},
});
const TODAY = '2026-12-26';

test('fails high and critical, lists moderate and low', () => {
  const r = evaluateAudit(
    report(
      advisory('critical', 'GHSA-aaaa-bbbb-cccc'),
      advisory('high'),
      advisory('moderate', 'GHSA-2222-3333-4444'),
      advisory('low', 'GHSA-5555-6666-7777'),
    ),
    [],
    TODAY,
  );
  assert.equal(r.failures.length, 2);
  assert.match(r.failures[0], /^CRITICAL GHSA-aaaa-bbbb-cccc effect@3.20.0 \(fixed in >=3.22.1\)/);
  assert.equal(r.warnings.length, 2);
  assert.deepEqual(evaluateAudit(report(), [], TODAY), { failures: [], warnings: [], accepted: [] });
});

test('accepts an allowlisted advisory until it expires, with its reason shown', () => {
  const entry = {
    id: 'GHSA-7589-6fvf-x4pw',
    reason: 'Prisma CLI only; no fix released',
    expires: '2027-01-31',
  };
  const ok = evaluateAudit(report(advisory('high')), [entry], TODAY);
  assert.deepEqual(ok.failures, []);
  assert.match(ok.accepted[0], /accepted until 2027-01-31: Prisma CLI only/);
  const expired = evaluateAudit(report(advisory('high')), [{ ...entry, expires: '2026-12-25' }], TODAY);
  assert.equal(expired.failures.length, 2); // the expiry, and the advisory itself
  assert.match(expired.failures[0], /expired on 2026-12-25/);
});

test('an allowlist entry must be complete, and must still match an advisory', () => {
  for (const bad of [
    {},
    { id: 'CVE-2026-1', reason: 'x', expires: '2027-01-01' },
    { id: 'GHSA-7589-6fvf-x4pw', reason: ' ', expires: '2027-01-01' },
    { id: 'GHSA-7589-6fvf-x4pw', reason: 'x', expires: 'soon' },
  ])
    assert.match(
      evaluateAudit(report(), [bad], TODAY).failures[0],
      /needs a GHSA id, a reason and an expires date/,
    );
  const stale = evaluateAudit(
    report(),
    [{ id: 'GHSA-7589-6fvf-x4pw', reason: 'x', expires: '2027-01-01' }],
    TODAY,
  );
  assert.match(stale.failures[0], /matches no current advisory: remove it/);
});

test('a report without advisories is a failed scan, never a clean one', () => {
  for (const r of [null, {}, { advisories: null }, { error: { code: 'ENOTFOUND' } }])
    assert.match(evaluateAudit(r, [], TODAY).failures[0], /scan did not run/);
});
