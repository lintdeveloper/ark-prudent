import { RecordRepaymentRequestSchema, SignInRequestSchema } from '@ark-prudent/contracts';
import { describe, expect, it } from 'vitest';
import { ApiException } from './api-exception';
import { parseInput } from './validation';

const fieldsOf = (schema: Parameters<typeof parseInput>[0], input: unknown) => {
  try {
    parseInput(schema, input);
  } catch (e) {
    if (e instanceof ApiException) return { code: e.code, fields: e.details.fields };
  }
  return undefined;
};

describe('parseInput', () => {
  it('lists every failing field with a stable code', () => {
    const r = fieldsOf(SignInRequestSchema, { email: 'not-an-email' });
    expect(r?.code).toBe('validation_failed');
    expect(r?.fields?.map((f) => [f.field, f.code])).toEqual([
      ['email', 'invalid_format'],
      ['password', 'required'],
    ]);
    expect(r?.fields?.[1]?.message).toBe('This field is required.');
    expect(r?.fields?.every((f) => f.message.endsWith('.'))).toBe(true);
  });

  it('refuses money sent as a JSON number, with the field code invalid_amount', () => {
    const r = fieldsOf(RecordRepaymentRequestSchema, {
      amount: 5000,
      receivedOn: '2026-12-01',
      reference: 'R1',
    });
    expect(r?.fields?.map((f) => [f.field, f.code])).toEqual([['amount', 'invalid_amount']]);
    expect(r?.fields?.[0]?.message).toContain('string of digits');
  });

  it('reports each unknown key at the key itself, so a client cannot smuggle a field in', () => {
    const r = fieldsOf(SignInRequestSchema, { email: 'a@b.co', password: 'x', tenantId: 't', role: 'admin' });
    expect(r?.fields).toEqual([
      { field: 'tenantId', code: 'not_allowed', message: 'This field is not allowed.' },
      { field: 'role', code: 'not_allowed', message: 'This field is not allowed.' },
    ]);
  });

  it('returns the parsed value on success', () => {
    expect(parseInput(SignInRequestSchema, { email: ' Ada@Example.com ', password: 'pw' })).toEqual({
      email: 'ada@example.com',
      password: 'pw',
    });
  });
});
