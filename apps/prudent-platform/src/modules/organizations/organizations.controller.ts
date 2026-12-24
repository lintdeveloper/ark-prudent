import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { AnyAuthenticated, RequireRoles } from '../authorization/require-roles.decorator';
import { CurrentActor } from '../identity/current-actor.decorator';
import { OrganizationsService } from './organizations.service';

const uuid = new ParseUUIDPipe({ version: undefined });

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('v1')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  /** The caller's user, organization and role, resolved from the database. */
  @Get('me')
  @AnyAuthenticated()
  me(@CurrentActor() actor: ActorContext) {
    return this.organizations.me(actor);
  }

  @Get('organizations')
  @AnyAuthenticated()
  list(@CurrentActor() actor: ActorContext) {
    return this.organizations.list(actor);
  }

  @Get('organizations/:id')
  @AnyAuthenticated()
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.organizations.get(actor, id);
  }

  @Get('organizations/:id/memberships')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier')
  memberships(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.organizations.memberships(actor, id);
  }
}
