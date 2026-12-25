import type { ActorContext } from '@ark-prudent/auth';
import type { CreateReportRequest } from '@ark-prudent/contracts';

/** A first draft on a transaction, or (with `supersedesReportId`) an amendment of a published one. */
export class DraftReportCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly transactionId: string,
    public readonly input: CreateReportRequest,
  ) {}
}
