import type { DatabaseClient } from './client';
import type { Prisma } from './generated/prisma/client';
import type { TenantScope, Tx } from './tenant-scope';

declare const organizationScopeBrand: unique symbol;

/**
 * A tenant scope narrowed to the organization the caller acts for (ADR-023). Built only after the
 * caller's membership has been resolved FROM THE DATABASE: never from an organization id in a
 * request. Repositories that read monitoring records take this, not a bare TenantScope.
 */
export type OrganizationScope = TenantScope & {
  readonly organizationId: string;
  readonly [organizationScopeBrand]: true;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function organizationScope(scope: TenantScope, organizationId: string): OrganizationScope {
  if (!UUID.test(organizationId)) throw new TypeError('organization id must be a UUID');
  return Object.freeze({ ...scope, organizationId }) as OrganizationScope;
}

/**
 * Like withTenantTx, and also sets the transaction-local `app.organization_id` that the record-level
 * RLS policies on transactions, access grants and repayments read. Both settings die with the
 * transaction. With no organization set those tables show nothing, so forgetting this fails closed.
 */
export async function withOrganizationTx<T>(
  db: DatabaseClient,
  scope: OrganizationScope,
  fn: (tx: Tx) => Promise<T>,
  options?: { isolationLevel?: Prisma.TransactionIsolationLevel; timeoutMs?: number },
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${scope.tenantId}, true)`;
      await setOrganizationContext(tx, scope);
      return fn(tx);
    },
    { isolationLevel: options?.isolationLevel, timeout: options?.timeoutMs ?? 10_000 },
  );
}

/**
 * Narrow an already tenant-scoped transaction to an organization, transaction-locally. The API uses
 * this to resolve the caller's membership and then act as that organization in ONE transaction, so
 * the membership it checked is the membership in force for every query that follows.
 */
export async function setOrganizationContext(tx: Tx, scope: OrganizationScope): Promise<void> {
  await tx.$queryRaw`SELECT set_config('app.organization_id', ${scope.organizationId}, true)`;
}
