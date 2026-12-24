import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { AnyAuthenticated } from '../authorization/require-roles.decorator';
import { CurrentActor } from './current-actor.decorator';

@ApiTags('identity')
@ApiBearerAuth()
@Controller('v1/identity')
export class IdentityController {
  /** The caller as Prudent resolved it: lets an integrator check their token before anything else. */
  @Get('me')
  @AnyAuthenticated()
  @ApiUnauthorizedResponse({ description: 'Missing or invalid credential' })
  me(@CurrentActor() actor: ActorContext) {
    return {
      kind: actor.kind,
      subject: actor.subject,
      tenantId: actor.tenantId,
      roles: actor.roles,
      actingAgent: actor.actingAgent ?? null,
    };
  }
}
