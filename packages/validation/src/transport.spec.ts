import { describe, expect, it } from 'vitest';
import {
  deployedOtlpEndpointIssue,
  otlpEndpointIssue,
  deployedPostgresUrlIssue,
  deployedSmtpUrlIssue,
  httpsUrlIssue,
} from './transport';

const pg = (query: string) => `postgresql://app:pw@db.internal:5432/ark${query}`;

describe('deployedPostgresUrlIssue', () => {
  it('accepts verify-full, with or without a CA bundle', () => {
    expect(deployedPostgresUrlIssue(pg('?sslmode=verify-full'))).toBeNull();
    expect(deployedPostgresUrlIssue(pg('?sslmode=verify-full&sslrootcert=/run/secrets/ca.pem'))).toBeNull();
  });

  it.each([
    ['no sslmode', ''],
    ['disable', '?sslmode=disable'],
    ['prefer', '?sslmode=prefer'],
    ['require (no certificate check)', '?sslmode=require'],
    ['verify-ca (no host name check)', '?sslmode=verify-ca'],
    ['sslmode given twice', '?sslmode=verify-full&sslmode=disable'],
    ['ssl=false alongside', '?sslmode=verify-full&ssl=false'],
    ['libpq compatibility switch', '?sslmode=verify-full&uselibpqcompat=true'],
  ])('refuses %s', (_label, query) => {
    expect(deployedPostgresUrlIssue(pg(query))).toMatch(/sslmode|override/);
  });

  it('refuses a host= override, which can point at a Unix socket with no TLS', () => {
    expect(deployedPostgresUrlIssue(pg('?sslmode=verify-full&host=/var/run/postgresql'))).toMatch(/host=/);
  });

  it('reads the parsed parameter, not a substring anywhere in the URL', () => {
    expect(deployedPostgresUrlIssue(pg('?application_name=sslmode=verify-full'))).not.toBeNull();
    expect(
      deployedPostgresUrlIssue('postgresql://app:sslmode=verify-full@db.internal:5432/ark?sslmode=disable'),
    ).not.toBeNull();
  });

  it('never repeats the URL, which carries a password', () => {
    const issue = deployedPostgresUrlIssue('postgresql://app:Sup3r-S3cret@db/ark');
    expect(issue).not.toContain('Sup3r-S3cret');
  });
});

describe('httpsUrlIssue', () => {
  it('accepts https and refuses anything else', () => {
    expect(httpsUrlIssue('https://acct.r2.cloudflarestorage.com')).toBeNull();
    expect(httpsUrlIssue('http://acct.r2.cloudflarestorage.com')).toMatch(/https/);
    expect(httpsUrlIssue('ftp://x')).toMatch(/https/);
    expect(httpsUrlIssue('not a url')).toMatch(/valid/);
  });
});

describe('deployedSmtpUrlIssue', () => {
  it('accepts implicit TLS and mandatory STARTTLS', () => {
    expect(deployedSmtpUrlIssue('smtps://user:pw@smtp.example.net:465')).toBeNull();
    expect(deployedSmtpUrlIssue('smtp://user:pw@smtp.example.net:587?requireTLS=true')).toBeNull();
  });

  it.each([
    ['plain smtp', 'smtp://user:pw@smtp.example.net:587'],
    ['opportunistic STARTTLS', 'smtp://user:pw@smtp.example.net:587?requireTLS=false'],
    ['certificate checks off', 'smtps://user:pw@smtp.example.net:465?tls.rejectUnauthorized=false'],
    ['TLS ignored', 'smtp://user:pw@smtp.example.net:587?requireTLS=true&ignoreTLS=true'],
    ['secure overridden', 'smtps://user:pw@smtp.example.net:465?secure=false'],
  ])('refuses %s', (_label, url) => {
    expect(deployedSmtpUrlIssue(url)).not.toBeNull();
  });
});

describe('deployedOtlpEndpointIssue', () => {
  it('accepts an https collector', () => {
    expect(deployedOtlpEndpointIssue('https://otel.internal:4318')).toBeNull();
  });

  it.each([
    ['a query string', 'https://otel.example.net/?api_key=Sup3r-S3cret'],
    ['an empty query', 'https://otel.example.net/?'],
    ['a fragment', 'https://otel.example.net/#Sup3r-S3cret'],
  ])('refuses %s, in every environment, and never repeats it', (_label, url) => {
    for (const issue of [otlpEndpointIssue(url), deployedOtlpEndpointIssue(url)]) {
      expect(issue).toMatch(/query string or fragment/);
      expect(issue).not.toContain('Sup3r-S3cret');
    }
    expect(otlpEndpointIssue('http://127.0.0.1:4318/otlp')).toBeNull();
  });

  it('refuses plain http, which would send traces in the clear', () => {
    expect(deployedOtlpEndpointIssue('http://otel.internal:4318')).toMatch(/https/);
  });

  it('refuses credentials in the URL, and never repeats them', () => {
    const issue = deployedOtlpEndpointIssue('https://ingest:Sup3r-S3cret@otel.example.net');
    expect(issue).toMatch(/OTEL_EXPORTER_OTLP_HEADERS/);
    expect(issue).not.toContain('Sup3r-S3cret');
  });
});
