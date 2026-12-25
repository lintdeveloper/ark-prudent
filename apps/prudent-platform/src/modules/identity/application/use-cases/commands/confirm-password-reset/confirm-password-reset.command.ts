import type { CallerInfo } from '../../../session-issuer.service';

export class ConfirmPasswordResetCommand {
  constructor(
    public readonly token: string,
    public readonly password: string,
    public readonly caller: CallerInfo,
  ) {}
}
