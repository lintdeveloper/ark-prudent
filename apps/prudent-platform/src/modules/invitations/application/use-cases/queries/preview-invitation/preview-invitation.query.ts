import type { CallerInfo } from '../../../../../identity/application/session-issuer.service';

export class PreviewInvitationQuery {
  constructor(
    public readonly token: string,
    public readonly caller: CallerInfo,
  ) {}
}
