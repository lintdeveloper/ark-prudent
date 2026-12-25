import type { ActorContext } from '@ark-prudent/auth';

export class PublishReportCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly reportId: string,
    public readonly issuesFound: boolean,
  ) {}
}
