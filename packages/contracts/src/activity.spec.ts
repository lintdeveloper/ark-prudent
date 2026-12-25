import { describe, expect, it } from 'vitest';
import { AuditListQuerySchema } from './activity';

describe('AuditListQuerySchema', () => {
  it("accepts a cursor only within PostgreSQL's bigint, so an oversized one is a 400, never a 500", () => {
    expect(AuditListQuerySchema.safeParse({ cursor: '999999999999999999' }).success).toBe(true);
    expect(AuditListQuerySchema.safeParse({ cursor: '9999999999999999999' }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ cursor: '-1' }).success).toBe(false);
  });
});
