import type { ActorContext } from '@ark-prudent/auth';

export class VerifyAuditTrailQuery {
  constructor(public readonly actor: ActorContext) {}
}
