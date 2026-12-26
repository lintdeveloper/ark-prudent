import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as contracts from './index';
import { maxJsonBodyBytes, patternChars } from './body-size';
import { DEFAULT_BODY_LIMIT_BYTES, REPORT_BODY_LIMIT_BYTES } from './http';
import { CreateReportRequestSchema } from './reports';

/** Request schemas whose routes declare a limit above the default. */
const LARGER: Record<string, number> = {
  CreateReportRequestSchema: REPORT_BODY_LIMIT_BYTES,
  UpdateReportRequestSchema: REPORT_BODY_LIMIT_BYTES,
};

/** JSON bodies the API parses whose schema is not named `*RequestSchema`. */
const OTHER_BODIES = ['PasswordResetConfirmSchema', 'InvitationTokenQuerySchema'];
const requestSchemas: [string, z.ZodType][] = Object.entries(contracts as Record<string, unknown>).filter(
  (e): e is [string, z.ZodType] =>
    (e[0].endsWith('RequestSchema') || OTHER_BODIES.includes(e[0])) && e[1] instanceof z.ZodType,
);
const schemaNamed = new Map(requestSchemas);

describe('request body limits (ARK-39)', () => {
  it('finds the request schemas', () => {
    expect(requestSchemas.length).toBeGreaterThan(25);
  });

  it.each(requestSchemas)('%s: its largest valid body fits its route limit', (name, schema) => {
    const limit = LARGER[name] ?? DEFAULT_BODY_LIMIT_BYTES;
    expect(maxJsonBodyBytes(schema)).toBeLessThanOrEqual(limit);
  });

  it('keeps the larger limit for schemas that need it, so the default is not quietly raised', () => {
    for (const name of Object.keys(LARGER))
      expect(maxJsonBodyBytes(schemaNamed.get(name)!)).toBeGreaterThan(DEFAULT_BODY_LIMIT_BYTES);
  });

  it('never underestimates: a real maximal report, every character escaped and pretty-printed, is within the count', () => {
    const full = (n: number) => '₦'.repeat(n);
    const body = {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      visitDates: Array.from({ length: 31 }, (_, d) => `2026-12-${String(d + 1).padStart(2, '0')}`),
      siteLocation: full(200),
      summary: full(5000),
      verifiedVolume: '999999999999999.999',
      findings: Array.from({ length: 50 }, () => ({
        category: 'procurement',
        severity: 'medium',
        note: full(2000),
        declaredQuantity: '999999999999999.999',
        verifiedQuantity: '999999999999999.999',
        unit: full(20),
        condition: full(500),
      })),
      supersedesReportId: '018f4be0-0000-7000-8000-000000000001',
      amendmentReason: full(1000),
    };
    expect(CreateReportRequestSchema.safeParse(body).success).toBe(true);
    // Escaped as Python's json.dumps sends it, and pretty-printed: the most a valid body costs.
    const escaped = JSON.stringify(body, null, 2).replace(
      /[^\x20-\x7e\n]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
    expect(JSON.parse(escaped)).toEqual(body);
    const bytes = Buffer.byteLength(escaped);
    expect(bytes).toBeGreaterThan(DEFAULT_BODY_LIMIT_BYTES);
    expect(bytes).toBeLessThanOrEqual(maxJsonBodyBytes(CreateReportRequestSchema));
  });

  it('refuses to size a field with no bound, naming it', () => {
    expect(() => maxJsonBodyBytes(z.object({ note: z.string() }))).toThrow(
      '$.note: a string with no maximum length',
    );
    expect(() => maxJsonBodyBytes(z.object({ tags: z.array(z.string().max(5)) }))).toThrow(
      '$.tags: an array',
    );
    expect(() => maxJsonBodyBytes(z.record(z.string(), z.string().max(5)))).toThrow('open-ended keys');
    expect(() => maxJsonBodyBytes(z.object({ v: z.custom<string>(() => true) }))).toThrow('no stated shape');
  });

  it('bounds an anchored pattern in characters, and refuses one it cannot bound', () => {
    expect(patternChars('^[A-Z]{2}$')).toBe(2);
    expect(patternChars('^\\d{1,15}(\\.\\d{1,3})?$')).toBe(19);
    expect(patternChars('^(?:ab|cdef)x?$')).toBe(5);
    expect(patternChars('^[^\\]]{5}$')).toBe(5);
    expect(patternChars('^\\s{2}$')).toBe(2);
    for (const open of ['^a+$', '^a*$', '^a{2,}$', 'a{1,3}$', '^a{1,3}', '^\\p{L}$'])
      expect(() => patternChars(open), open).toThrow();
    // In JavaScript ^a|b$ is (^a)|(b$): neither side is anchored at both ends.
    expect(() => patternChars('^a|b$')).toThrow('alternation outside any group');
  });

  it('bounds text by its input, before trimming', () => {
    expect(
      contracts.RaiseAlertRequestSchema.safeParse({
        title: 'x',
        detail: 'y' + '\n'.repeat(20_000),
        severity: 'high',
      }).success,
    ).toBe(false);
  });
});
