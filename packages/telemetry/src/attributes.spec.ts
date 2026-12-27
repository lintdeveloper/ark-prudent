import { describe, expect, it } from 'vitest';
import { MAX_SQL_LENGTH, sanitizeSql, scrubAttributes } from './attributes';

describe('sanitizeSql', () => {
  it('keeps placeholders, identifiers and casts, and replaces every literal', () => {
    expect(
      sanitizeSql(
        `SELECT "u"."email", v1 FROM users u WHERE u.id = $1::uuid AND u.email = 'person@example.com' ` +
          `AND u.age > 42 AND u.score < 3.5e2 LIMIT $2`,
      ),
    ).toBe(
      `SELECT "u"."email", v1 FROM users u WHERE u.id = $1::uuid AND u.email = ? AND u.age > ? AND u.score < ? LIMIT $2`,
    );
  });

  it('replaces escaped, prefixed and dollar-quoted strings whole', () => {
    expect(sanitizeSql(`SELECT 'it''s secret', E'esc\\'aped', $$body 'x'$$, $tag$more$tag$`)).toBe(
      'SELECT ?, ?, ?, ?',
    );
  });

  it('ends a plain literal at its quote: a backslash escapes nothing there (standard_conforming_strings)', () => {
    expect(sanitizeSql(`INSERT INTO t VALUES ('C:\\', 'bob@example.com')`)).toBe(
      'INSERT INTO t VALUES (?, ?)',
    );
    expect(sanitizeSql(`SELECT E'a\\'b', 'bob@example.com'`)).toBe('SELECT ?, ?');
  });

  it('removes comments, which can quote anything', () => {
    expect(sanitizeSql(`SELECT a -- 'bob@example.com\nFROM t /* bob@example.com /* nested */ */`)).toBe(
      'SELECT a  \nFROM t  ',
    );
  });

  it('keeps placeholders and quoted identifiers, and a $ inside a word', () => {
    expect(sanitizeSql(`SELECT "it's", a$b$ FROM t WHERE x = $1 AND y = $tag$bob@example.com$tag$`)).toBe(
      `SELECT "it's", a$b$ FROM t WHERE x = $1 AND y = ?`,
    );
  });

  it.each([
    ['an unterminated literal', `SELECT 'bob@example.com`],
    ['an unterminated E literal', `SELECT E'bob\\'`],
    ['an unterminated dollar body', `SELECT $q$bob@example.com`],
    ['an unterminated block comment', `SELECT 1 /* bob@example.com`],
    ['an unterminated identifier', `SELECT "bob@example.com`],
  ])('fails closed on %s: no statement at all', (_label, sql) => {
    expect(sanitizeSql(sql)).toBeNull();
    expect(scrubAttributes({ 'db.query.text': sql, 'db.system': 'postgresql' })).toEqual({
      'db.system': 'postgresql',
    });
  });

  it('replaces a SET value, which the session lock timeout writes inline', () => {
    expect(sanitizeSql(`SET LOCAL lock_timeout = '250ms'`)).toBe('SET LOCAL lock_timeout = ?');
  });

  it('bounds the length', () => {
    expect(sanitizeSql(`SELECT ${'x, '.repeat(5_000)}y`)).toHaveLength(MAX_SQL_LENGTH);
  });
});

describe('scrubAttributes', () => {
  const recorded = {
    // allowed
    'http.request.method': 'POST',
    'http.route': '/v1/auth/sign-in',
    'http.response.status_code': 200,
    'db.system': 'postgresql',
    'ark.event_type': 'email.password_reset',
    // forbidden: what instrumentations record about a request and its caller
    'url.full': 'https://api.example/v1/reset?token=abc123',
    'http.url': 'https://api.example/v1/reset?token=abc123',
    'http.target': '/v1/reset?token=abc123',
    'url.path': '/v1/reset/abc123',
    'url.query': 'token=abc123',
    'client.address': '203.0.113.7',
    'http.client_ip': '203.0.113.7',
    'net.peer.ip': '203.0.113.7',
    'user_agent.original': 'Mozilla/5.0',
    'http.user_agent': 'Mozilla/5.0',
    'http.request.header.authorization': ['Bearer abc123'],
    'db.user': 'prudent_app',
    'db.connection_string': 'postgresql://db/ark',
    'enduser.id': 'user-1',
    'db.statement': `SELECT * FROM users WHERE email = 'person@example.com'`,
  };

  it('keeps only the allowlist and our own attributes', () => {
    expect(scrubAttributes(recorded)).toEqual({
      'http.request.method': 'POST',
      'http.route': '/v1/auth/sign-in',
      'http.response.status_code': 200,
      'db.system': 'postgresql',
      'ark.event_type': 'email.password_reset',
      'db.statement': 'SELECT * FROM users WHERE email = ?',
    });
  });

  it('lets nothing through that carries the token, the address or the email', () => {
    const out = JSON.stringify(scrubAttributes(recorded));
    for (const leak of ['abc123', '203.0.113.7', 'person@example.com', 'Mozilla', 'prudent_app'])
      expect(out).not.toContain(leak);
  });
});
