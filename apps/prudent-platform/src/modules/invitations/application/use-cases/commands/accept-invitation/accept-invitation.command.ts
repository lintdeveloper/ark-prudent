import type { CallerInfo } from '../../../../../identity/application/session-issuer.service';

export class AcceptInvitationCommand {
  constructor(
    public readonly token: string,
    public readonly password: string,
    public readonly caller: CallerInfo,
  ) {}
}
