import type { ActorContext } from '@ark-prudent/auth';
import type { ReportListQuery } from '@ark-prudent/contracts';

export class ListBookReportsQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly filter: ReportListQuery,
  ) {}
}
