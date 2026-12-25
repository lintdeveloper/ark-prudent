import { Inject, Injectable } from '@nestjs/common';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { type Auth, BETTER_AUTH } from '../../../../infrastructure/better-auth';
import { SignOutCommand } from './sign-out.command';

/** Revokes this session at once: the same token is refused on the next request. */
@Injectable()
export class SignOutHandler implements IUseCase<SignOutCommand, void> {
  constructor(@Inject(BETTER_AUTH) private readonly auth: Auth) {}

  async execute({ bearer }: SignOutCommand): Promise<void> {
    await this.auth.api.signOut({ headers: new Headers({ authorization: `Bearer ${bearer}` }) });
  }
}
