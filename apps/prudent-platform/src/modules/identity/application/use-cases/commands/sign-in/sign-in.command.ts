import type { CallerInfo } from '../../../session-issuer.service';

export class SignInCommand {
  constructor(
    public readonly email: string,
    public readonly password: string,
    public readonly caller: CallerInfo,
  ) {}
}
