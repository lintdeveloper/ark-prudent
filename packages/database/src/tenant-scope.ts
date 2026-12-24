import type { Prisma } from './generated/prisma/client';
import type { DatabaseClient } from './client';

declare const tenantScopeBrand: unique symbol;

/**
 * Proof that a tenant id came from an authenticated actor (or a trusted system job), not from a
 * request field. Repositories take a TenantScope, never a bare string.
 */
export type TenantScope = { readonly tenantId: string; readonly [tenantScopeBrand]: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function tenantScope(tenantId: string): TenantScope {
  if (!UUID.test(tenantId)) throw new TypeError('tenant id must be a UUID');
  return Object.freeze({ tenantId }) as TenantScope;
}

export type Tx = Prisma.TransactionClient;

/**
 * Run `fn` in a transaction whose row-level-security context is `scope`'s tenant.
 *
 * The tenant is set with `set_config(..., is_local => true)`, so it dies with the transaction and
 * can never leak to the next borrower of the pooled connection. A query issued outside this runner
 * has no tenant set, and every RLS policy then matches zero rows: the failure mode is "sees
 * nothing", never "sees everyone".
 */
export async function withTenantTx<T>(
  db: DatabaseClient,
  scope: TenantScope,
  fn: (tx: Tx) => Promise<T>,
  options?: { isolationLevel?: Prisma.TransactionIsolationLevel; timeoutMs?: number },
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${scope.tenantId}, true)`;
      return fn(tx);
    },
    { isolationLevel: options?.isolationLevel, timeout: options?.timeoutMs ?? 10_000 },
  );
}
