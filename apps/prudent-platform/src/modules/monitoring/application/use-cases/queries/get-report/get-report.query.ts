import type { ActorContext } from '@ark-prudent/auth';

export class GetReportQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly reportId: string,
  ) {}
}
