import type { ActorContext } from '@ark-prudent/auth';
import type { UpdateReportRequest } from '@ark-prudent/contracts';

export class UpdateReportCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly reportId: string,
    public readonly input: UpdateReportRequest,
  ) {}
}
