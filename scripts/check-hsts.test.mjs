// node --test scripts/  — the rules check-hsts.mjs applies to a deployed edge (S1/session-21).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MIN_MAX_AGE, hstsIssues, httpRedirectIssues, parseHsts } from './check-hsts.mjs';

test('parses the directives, case-insensitively and quoted', () => {
  assert.deepEqual(parseHsts('max-age=31536000; includeSubDomains'), {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: false,
  });
  assert.deepEqual(parseHsts('MAX-AGE="63072000";preload;includesubdomains'), {
    maxAge: 63072000,
    includeSubDomains: true,
    preload: true,
  });
});

test('refuses a malformed or repeated directive', () => {
  for (const bad of ['', 'includeSubDomains', 'max-age=abc', 'max-age=-1', 'max-age=1; max-age=2'])
    assert.equal(parseHsts(bad), null, bad);
});

test('passes a year or more, and fails anything shorter, missing or doubled', () => {
  assert.deepEqual(hstsIssues([`max-age=${MIN_MAX_AGE}`]), []);
  assert.match(hstsIssues(['max-age=86400'])[0], /below 31536000/);
  assert.match(hstsIssues([])[0], /no Strict-Transport-Security/);
  assert.match(hstsIssues(['max-age=31536000', 'max-age=31536000'])[0], /more than one/);
  assert.match(hstsIssues(['max-age=0'])[0], /below/); // max-age=0 REMOVES the policy
});

test('requires includeSubDomains only when asked, and refuses preload without it', () => {
  assert.deepEqual(hstsIssues(['max-age=31536000']), []);
  assert.match(
    hstsIssues(['max-age=31536000'], { requireSubdomains: true })[0],
    /includeSubDomains is required/,
  );
  assert.match(hstsIssues(['max-age=31536000; preload'])[0], /preload without includeSubDomains/);
});

test('plain HTTP must permanently redirect to the same host over https', () => {
  const origin = 'https://api.example.com';
  assert.deepEqual(httpRedirectIssues(301, 'https://api.example.com/', origin), []);
  assert.deepEqual(httpRedirectIssues(308, 'https://api.example.com/x', origin), []);
  assert.match(httpRedirectIssues(200, null, origin)[0], /not a permanent redirect/);
  assert.match(httpRedirectIssues(302, 'https://api.example.com/', origin)[0], /not a permanent redirect/);
  assert.match(httpRedirectIssues(301, 'http://api.example.com/', origin)[0], /not https/);
  assert.match(httpRedirectIssues(301, 'https://evil.example.net/', origin)[0], /another host/);
});
