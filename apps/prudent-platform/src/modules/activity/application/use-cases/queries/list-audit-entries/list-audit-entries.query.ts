import type { ActorContext } from '@ark-prudent/auth';

export class ListAuditEntriesQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly page: { afterSeq: bigint; perPage: number; type?: string },
  ) {}
}
