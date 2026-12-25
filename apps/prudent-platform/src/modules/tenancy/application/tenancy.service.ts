import { Inject, Injectable } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';
import {
  type DatabaseClient,
  type TenantScope,
  type Tx,
  tenantScope,
  withTenantTx,
} from '@ark-prudent/database';
import { DATABASE } from '../../../infrastructure/database.module';

/**
 * Tenancy: the only way application code obtains a TenantScope (from an authenticated actor) and
 * the only way it opens a tenant transaction (RLS context set, transaction-local).
 */
@Injectable()
export class TenancyService {
  constructor(@Inject(DATABASE) private readonly db: DatabaseClient) {}

  scopeOf(actor: ActorContext): TenantScope {
    return tenantScope(actor.tenantId);
  }

  inTenant<T>(scope: TenantScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withTenantTx(this.db, scope, fn);
  }
}
