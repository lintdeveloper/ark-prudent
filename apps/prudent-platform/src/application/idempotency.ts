import { AsyncLocalStorage } from 'node:async_hooks';
import { type TenantScope, type Tx, beginIdempotency, completeIdempotency } from '@ark-prudent/database';
import { ApiException } from '../infrastructure/api-exception';

/**
 * The `Idempotency-Key` of the request being served, carried from the HTTP layer to the one place
 * that opens its transaction (ADR-009). The interceptor puts it here; `MembershipService.asMember`
 * claims it INSIDE the request's tenant transaction, so the key's record and the request's effect
 * commit together or not at all:
 *
 *   - a request that fails rolls the claim back with everything else, so its key is free to retry;
 *   - a second request with the key waits on the first's row, then replays what it committed;
 *   - there is no window in which the effect is committed and the key is not (or the reverse),
 *     which a claim in a transaction of its own would leave open across a crash.
 *
 * What is stored is the use-case's result, and a replay returns it to the same controller, so the
 * response is built the same way both times.
 */
export type PendingIdempotency = {
  key: string;
  requestHash: string;
  /** The route's status, recorded with the result. */
  status: number;
  /** Set once the first tenant transaction of the request has taken the key. */
  claimed: boolean;
  /** Set when the result came from an earlier request, so the response says so. */
  replayed: boolean;
};

/** How long an unfinished claim blocks the key before another request may take it over. */
export const IDEMPOTENCY_LEASE_MS = 30_000;

const store = new AsyncLocalStorage<PendingIdempotency>();

export function runWithIdempotency<T>(pending: PendingIdempotency, fn: () => T): T {
  return store.run(pending, fn);
}

/**
 * Run `work` as the request's idempotent effect, inside `tx`. Without a key (or once the key is
 * claimed by an earlier transaction of the same request) it simply runs.
 */
export async function idempotent<T>(tx: Tx, scope: TenantScope, work: () => Promise<T>): Promise<T> {
  const pending = store.getStore();
  if (!pending || pending.claimed) return work();
  pending.claimed = true;
  const begun = await beginIdempotency(tx, scope, {
    key: pending.key,
    requestHash: pending.requestHash,
    leaseMs: IDEMPOTENCY_LEASE_MS,
  });
  switch (begun.kind) {
    case 'replay':
      pending.replayed = true;
      return begun.responseBody as T;
    case 'conflict':
      throw new ApiException('idempotency_key_reused', {
        message: 'This Idempotency-Key was already used for a different request.',
      });
    case 'in_progress':
      throw new ApiException('idempotency_in_progress');
    case 'started': {
      const result = await work();
      await completeIdempotency(tx, scope, {
        key: pending.key,
        responseStatus: pending.status,
        // Stored as the response would serialise it, so a replay hands the controller the same values.
        responseBody: JSON.parse(JSON.stringify(result ?? null)) as unknown,
      });
      return result;
    }
  }
}
