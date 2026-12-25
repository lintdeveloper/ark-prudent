import { describe, expect, it } from 'vitest';
import { CreateOrganizationRequestSchema, UpdateOrganizationRequestSchema } from './organizations';

const investee = { type: 'investee', name: 'Kano Grains Ltd' } as const;
const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  r.error?.issues.map((i) => i.path.join('.')) ?? [];

describe('a CAC registration in a request', () => {
  it('accepts a pasted prefix that agrees with the type, and stores the digits', () => {
    const r = CreateOrganizationRequestSchema.parse({
      ...investee,
      registrationType: 'RC',
      registrationNumber: 'rc-1234 567',
    });
    expect(r.registrationNumber).toBe('1234567');
    expect(
      CreateOrganizationRequestSchema.parse({
        ...investee,
        registrationType: 'BN',
        registrationNumber: '42',
      }),
    ).toMatchObject({ registrationNumber: '42' });
  });

  it("refuses a prefix that names another type, rather than re-typing someone else's company", () => {
    const r = CreateOrganizationRequestSchema.safeParse({
      ...investee,
      registrationType: 'RC',
      registrationNumber: 'BN 1234567',
    });
    expect(issues(r)).toEqual(['registrationNumber']);
    const u = UpdateOrganizationRequestSchema.safeParse({
      registrationType: 'LP',
      registrationNumber: 'LLP 77',
      reason: 'r',
    });
    expect(issues(u)).toEqual(['registrationNumber']);
  });

  it('refuses a prefixed number without a type, which could contradict the type on record', () => {
    const u = UpdateOrganizationRequestSchema.safeParse({ registrationNumber: 'BN 1234567', reason: 'r' });
    expect(issues(u)).toEqual(['registrationType']);
    expect(
      UpdateOrganizationRequestSchema.parse({ registrationNumber: '1234568', reason: 'r' }),
    ).toMatchObject({
      registrationNumber: '1234568',
    });
  });

  it('refuses anything but up to eight digits', () => {
    expect(
      issues(
        CreateOrganizationRequestSchema.safeParse({
          ...investee,
          registrationType: 'RC',
          registrationNumber: 'RC 123456789',
        }),
      ),
    ).toEqual(['registrationNumber']);
  });
});
