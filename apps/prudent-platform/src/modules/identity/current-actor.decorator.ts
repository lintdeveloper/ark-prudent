import { createParamDecorator, type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { ActorContext } from '@ark-prudent/auth';

export type RequestWithActor = { actor?: ActorContext };

/** The authenticated actor. Throws rather than returning undefined, so a handler cannot forget to check. */
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): ActorContext => {
  const actor = ctx.switchToHttp().getRequest<RequestWithActor>().actor;
  if (!actor) throw new UnauthorizedException();
  return actor;
});
