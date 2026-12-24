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
    expect(fieldsOf(SignInRequestSchema, { email: 'not-an-email' })).toEqual({
      code: 'validation_failed',
      fields: [
        { field: 'email', code: 'invalid_format', message: expect.any(String) },
        { field: 'password', code: 'required', message: 'This field is required.' },
      ],
    });
  });

  it('refuses money sent as a JSON number, with the field code invalid_amount', () => {
    const r = fieldsOf(RecordRepaymentRequestSchema, {
      amount: 5000,
      receivedOn: '2026-12-01',
      reference: 'R1',
    });
    expect(r?.fields).toEqual([{ field: 'amount', code: 'invalid_amount', message: expect.any(String) }]);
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
