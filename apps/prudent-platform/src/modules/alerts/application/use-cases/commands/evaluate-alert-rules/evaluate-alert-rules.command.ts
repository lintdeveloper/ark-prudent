import type { ActorContext } from '@ark-prudent/auth';

/**
 * Run the scheduled alert rules for one tenant, as of `today` (UTC calendar date). `requestedBy` is
 * the administrator who asked, on the route; the schedule asks for no one.
 */
export class EvaluateAlertRulesCommand {
  constructor(
    readonly tenantId: string,
    readonly today: string,
    readonly requestedBy?: ActorContext,
  ) {}
}
