import { describe, expect, it } from 'vitest';
import { uniqueViolation } from './prisma-organization.repository';

/** The shape Prisma 7 + adapter-pg raises for a raw query's unique violation (captured from a real run). */
const violation = (index: string, originalCode = '23505') => ({
  name: 'PrismaClientKnownRequestError',
  code: 'P2010',
  meta: {
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: {
        originalCode,
        kind: 'UniqueConstraintViolation',
        constraint: { index },
        table: 'organizations',
      },
    },
  },
});

describe('uniqueViolation', () => {
  it('names the organization key a concurrent edit collided on', () => {
    expect(uniqueViolation(violation('organizations_registration_key'))).toBe('registration_taken');
    expect(uniqueViolation(violation('organizations_tenant_id_name_key'))).toBe('name_taken');
  });

  it('leaves every other error alone', () => {
    expect(uniqueViolation(violation('some_other_key'))).toBeNull();
    expect(uniqueViolation(violation('organizations_tenant_id_name_key', '23514'))).toBeNull();
    expect(uniqueViolation(new Error('boom'))).toBeNull();
    expect(uniqueViolation(undefined)).toBeNull();
  });
});
