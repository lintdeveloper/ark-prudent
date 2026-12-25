import type { CallerInfo } from '../../../session-issuer.service';

export class RequestPasswordResetCommand {
  constructor(
    public readonly email: string,
    public readonly caller: CallerInfo,
  ) {}
}
