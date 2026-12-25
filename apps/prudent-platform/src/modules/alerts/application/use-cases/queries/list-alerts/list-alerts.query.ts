import type { PageRequest } from '../../../../../../infrastructure/keyset';
import type { ActorContext } from '@ark-prudent/auth';
import type { AlertRule, AlertStatus } from '@ark-prudent/contracts';

export class ListAlertsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly page: PageRequest,
    public readonly status?: AlertStatus,
    public readonly rule?: AlertRule,
  ) {}
}
