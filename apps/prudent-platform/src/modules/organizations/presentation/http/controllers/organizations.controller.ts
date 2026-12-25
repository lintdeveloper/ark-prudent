import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { OrganizationListQuerySchema, PageQuerySchema } from '@ark-prudent/contracts';
import { ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import {
  AnyAuthenticated,
  RequireRoles,
} from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { GetMeQuery } from '../../../application/use-cases/queries/get-me/get-me.query';
import { GetMeHandler } from '../../../application/use-cases/queries/get-me/get-me.handler';
import { ListOrganizationsQuery } from '../../../application/use-cases/queries/list-organizations/list-organizations.query';
import { ListOrganizationsHandler } from '../../../application/use-cases/queries/list-organizations/list-organizations.handler';
import { GetOrganizationQuery } from '../../../application/use-cases/queries/get-organization/get-organization.query';
import { GetOrganizationHandler } from '../../../application/use-cases/queries/get-organization/get-organization.handler';
import { ListMembershipsQuery } from '../../../application/use-cases/queries/list-memberships/list-memberships.query';
import { ListMembershipsHandler } from '../../../application/use-cases/queries/list-memberships/list-memberships.handler';

const uuid = new ParseUUIDPipe({ version: undefined });

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('v1')
export class OrganizationsController {
  constructor(
    private readonly getMe: GetMeHandler,
    private readonly listOrganizations: ListOrganizationsHandler,
    private readonly getOrganization: GetOrganizationHandler,
    private readonly listMemberships: ListMembershipsHandler,
  ) {}

  /** The caller's user, organization and role, resolved from the database. */
  @Get('me')
  @AnyAuthenticated()
  @ResponseMessage('Profile retrieved')
  me(@CurrentActor() actor: ActorContext) {
    return this.getMe.execute(new GetMeQuery(actor));
  }

  @Get('organizations')
  @AnyAuthenticated()
  @ResponseMessage('Organizations retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const { type, status, ...paging } = parseInput(
      OrganizationListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return paginate(
      await this.listOrganizations.execute(new ListOrganizationsQuery(actor, { type, status })),
      (o) => o.id,
      paging,
    );
  }

  @Get('organizations/:id')
  @AnyAuthenticated()
  @ResponseMessage('Organization retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.getOrganization.execute(new GetOrganizationQuery(actor, id));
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
    return paginate(
      await this.listMemberships.execute(new ListMembershipsQuery(actor, id)),
      (m) => m.id,
      paging,
    );
  }
}
