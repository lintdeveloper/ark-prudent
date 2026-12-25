import type { ActorContext } from '@ark-prudent/auth';
import type { EvidenceUploadFields } from '@ark-prudent/contracts';

/** The uploaded file as the HTTP layer received it. */
export type UploadedFile = { buffer: Buffer; originalname: string; size: number };

export class AttachEvidenceCommand {
  constructor(
    public readonly actor: ActorContext,
    public readonly reportId: string,
    public readonly file: UploadedFile | undefined,
    public readonly fields: EvidenceUploadFields,
  ) {}
}
