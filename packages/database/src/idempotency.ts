import type { TenantScope, Tx } from './tenant-scope';

export type IdempotencyBegin =
  | { kind: 'started' }
  | { kind: 'replay'; responseStatus: number; responseBody: unknown }
  | { kind: 'conflict' }
  | { kind: 'in_progress' };

/**
 * Claim an idempotency key for a request, inside the caller's tenant transaction.
 *
 * Semantics (scope = tenant + key):
 *   - first sight            -> started (caller does the work, then `completeIdempotency`)
 *   - same key, same request -> replay of the stored response, never a second effect
 *   - same key, other request-> conflict (422): a key names ONE request
 *   - same key, still running-> in_progress (409) until its lease expires
 *
 * `requestHash` must cover every dimension that makes two requests different, including the
 * concrete resource id and not just the route template, or two different requests collide.
 */
export async function beginIdempotency(
  tx: Tx,
  scope: TenantScope,
  input: { key: string; requestHash: string; leaseMs: number },
): Promise<IdempotencyBegin> {
  const inserted = await tx.$queryRaw<{ key: string }[]>`
    INSERT INTO idempotency_records (tenant_id, key, request_hash, status, locked_until)
    VALUES (${scope.tenantId}::uuid, ${input.key}, ${input.requestHash}, 'in_progress',
            now() + (${input.leaseMs}::int * interval '1 millisecond'))
    ON CONFLICT (tenant_id, key) DO NOTHING
    RETURNING key`;
  if (inserted.length === 1) return { kind: 'started' };

  const [existing] = await tx.$queryRaw<
    {
      request_hash: string;
      status: string;
      response_status: number | null;
      response_body: unknown;
      expired: boolean;
    }[]
  >`
    SELECT request_hash, status, response_status, response_body, locked_until < now() AS expired
      FROM idempotency_records
     WHERE tenant_id = ${scope.tenantId}::uuid AND key = ${input.key}
       FOR UPDATE`;
  if (!existing) throw new Error('idempotency record vanished under lock');
  if (existing.request_hash !== input.requestHash) return { kind: 'conflict' };
  if (existing.status === 'completed') {
    return {
      kind: 'replay',
      responseStatus: existing.response_status ?? 200,
      responseBody: existing.response_body,
    };
  }
  if (!existing.expired) return { kind: 'in_progress' };

  // The previous holder's lease ran out without completing: take the key over.
  await tx.$executeRaw`
    UPDATE idempotency_records
       SET locked_until = now() + (${input.leaseMs}::int * interval '1 millisecond')
     WHERE tenant_id = ${scope.tenantId}::uuid AND key = ${input.key}`;
  return { kind: 'started' };
}

export async function completeIdempotency(
  tx: Tx,
  scope: TenantScope,
  input: { key: string; responseStatus: number; responseBody: unknown },
): Promise<void> {
  const n = await tx.$executeRaw`
    UPDATE idempotency_records
       SET status = 'completed', response_status = ${input.responseStatus},
           response_body = ${JSON.stringify(input.responseBody ?? null)}::jsonb, completed_at = now()
     WHERE tenant_id = ${scope.tenantId}::uuid AND key = ${input.key} AND status = 'in_progress'`;
  if (n !== 1) throw new Error('completeIdempotency: no in-progress record for this key');
}
