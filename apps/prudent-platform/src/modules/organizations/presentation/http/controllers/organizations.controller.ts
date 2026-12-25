import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { PageQuerySchema } from '@ark-prudent/contracts';
import { ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import {
  AnyAuthenticated,
  RequireRoles,
} from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { OrganizationsService } from '../../../organizations.service';

const uuid = new ParseUUIDPipe({ version: undefined });

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('v1')
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}

  /** The caller's user, organization and role, resolved from the database. */
  @Get('me')
  @AnyAuthenticated()
  @ResponseMessage('Profile retrieved')
  me(@CurrentActor() actor: ActorContext) {
    return this.organizations.me(actor);
  }

  @Get('organizations')
  @AnyAuthenticated()
  @ResponseMessage('Organizations retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.organizations.list(actor), (o) => o.id, paging);
  }

  @Get('organizations/:id')
  @AnyAuthenticated()
  @ResponseMessage('Organization retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.organizations.get(actor, id);
  }

  @Get('organizations/:id/memberships')
  @RequireRoles('prudent_admin', 'prudent_analyst', 'prudent_verifier')
  @ResponseMessage('Memberships retrieved')
  async memberships(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.organizations.memberships(actor, id), (m) => m.id, paging);
  }
}
