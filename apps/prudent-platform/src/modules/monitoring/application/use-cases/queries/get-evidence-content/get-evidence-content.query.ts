import type { ActorContext } from '@ark-prudent/auth';

export class GetEvidenceContentQuery {
  constructor(
    public readonly actor: ActorContext,
    public readonly reportId: string,
    public readonly evidenceId: string,
  ) {}
}

export type EvidenceContent = { bytes: Buffer; contentType: string; fileName: string };
