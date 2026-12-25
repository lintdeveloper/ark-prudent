import type { ActorContext } from '@ark-prudent/auth';

export class SubmitReportCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly reportId: string,
  ) {}
}
