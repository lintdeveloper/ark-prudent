import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { ChangeMembershipRequestSchema, MembershipStatusRequestSchema } from '@ark-prudent/contracts';
import { ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { ChangeMembershipCommand } from '../../../application/use-cases/commands/change-membership/change-membership.command';
import { ChangeMembershipHandler } from '../../../application/use-cases/commands/change-membership/change-membership.handler';

const uuid = new ParseUUIDPipe({ version: undefined });

/** Managing people (ADR-032): Prudent administrators only, and never on their own membership. */
@ApiTags('organizations')
@ApiBearerAuth()
@Controller('v1/memberships')
export class MembershipsController {
  constructor(private readonly changeMembership: ChangeMembershipHandler) {}

  @Post(':id/suspend')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Membership suspended')
  suspend(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const { reason } = parseInput(MembershipStatusRequestSchema, body);
    return this.changeMembership.execute(new ChangeMembershipCommand(actor, id, { kind: 'suspend', reason }));
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Membership reactivated')
  reactivate(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const { reason } = parseInput(MembershipStatusRequestSchema, body);
    return this.changeMembership.execute(
      new ChangeMembershipCommand(actor, id, { kind: 'reactivate', reason }),
    );
  }

  @Post(':id/end')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Membership ended')
  end(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const { reason } = parseInput(MembershipStatusRequestSchema, body);
    return this.changeMembership.execute(new ChangeMembershipCommand(actor, id, { kind: 'end', reason }));
  }

  @Patch(':id')
  @RequireRoles('prudent_admin')
  @ResponseMessage('Role changed')
  changeRole(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const request = parseInput(ChangeMembershipRequestSchema, body);
    return this.changeMembership.execute(
      new ChangeMembershipCommand(actor, id, { kind: 'role', ...request }),
    );
  }
}
