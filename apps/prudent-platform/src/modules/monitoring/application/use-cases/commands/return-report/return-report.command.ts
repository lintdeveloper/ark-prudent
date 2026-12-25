import type { ActorContext } from '@ark-prudent/auth';
import type { ReturnReportRequest } from '@ark-prudent/contracts';

export class ReturnReportCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly reportId: string,
    public readonly input: ReturnReportRequest,
  ) {}
}
