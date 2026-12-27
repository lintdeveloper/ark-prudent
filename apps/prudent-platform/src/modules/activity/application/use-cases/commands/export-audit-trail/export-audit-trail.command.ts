import type { ActorContext } from '@ark-prudent/auth';

export class ExportAuditTrailCommand {
  constructor(public readonly actor: ActorContext) {}
}
