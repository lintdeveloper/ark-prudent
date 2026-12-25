import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import {
  CreateOrganizationRequestSchema,
  OrganizationStatusRequestSchema,
  UpdateOrganizationContactRequestSchema,
  UpdateOrganizationRequestSchema,
  VerifyOrganizationRequestSchema,
} from '@ark-prudent/contracts';
import { ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { ArchiveOrganizationCommand } from '../../../application/use-cases/commands/archive-organization/archive-organization.command';
import { ArchiveOrganizationHandler } from '../../../application/use-cases/commands/archive-organization/archive-organization.handler';
import { CreateOrganizationCommand } from '../../../application/use-cases/commands/create-organization/create-organization.command';
import { CreateOrganizationHandler } from '../../../application/use-cases/commands/create-organization/create-organization.handler';
import { ReactivateOrganizationCommand } from '../../../application/use-cases/commands/reactivate-organization/reactivate-organization.command';
import { ReactivateOrganizationHandler } from '../../../application/use-cases/commands/reactivate-organization/reactivate-organization.handler';
import { SuspendOrganizationCommand } from '../../../application/use-cases/commands/suspend-organization/suspend-organization.command';
import { SuspendOrganizationHandler } from '../../../application/use-cases/commands/suspend-organization/suspend-organization.handler';
import { UpdateOrganizationContactCommand } from '../../../application/use-cases/commands/update-organization-contact/update-organization-contact.command';
import { UpdateOrganizationContactHandler } from '../../../application/use-cases/commands/update-organization-contact/update-organization-contact.handler';
import { UpdateOrganizationCommand } from '../../../application/use-cases/commands/update-organization/update-organization.command';
import { UpdateOrganizationHandler } from '../../../application/use-cases/commands/update-organization/update-organization.handler';
import { VerifyOrganizationCommand } from '../../../application/use-cases/commands/verify-organization/verify-organization.command';
import { VerifyOrganizationHandler } from '../../../application/use-cases/commands/verify-organization/verify-organization.handler';

const uuid = new ParseUUIDPipe({ version: undefined });
const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;
const OPERATORS = ['prudent_admin', 'prudent_analyst'] as const;

/**
 * Organization profiles (ADR-031): Prudent records and maintains investees and investors; a
 * member keeps its own organization's contact details current. Reads are on OrganizationsController.
 */
@ApiTags('organizations')
@ApiBearerAuth()
@Controller('v1/organizations')
export class OrganizationProfilesController {
  constructor(
    private readonly createOrganization: CreateOrganizationHandler,
    private readonly updateOrganization: UpdateOrganizationHandler,
    private readonly updateContact: UpdateOrganizationContactHandler,
    private readonly verifyOrganization: VerifyOrganizationHandler,
    private readonly suspendOrganization: SuspendOrganizationHandler,
    private readonly reactivateOrganization: ReactivateOrganizationHandler,
    private readonly archiveOrganization: ArchiveOrganizationHandler,
  ) {}

  @Post()
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Organization created')
  create(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    return this.createOrganization.execute(
      new CreateOrganizationCommand(actor, parseInput(CreateOrganizationRequestSchema, body)),
    );
  }

  @Patch(':id')
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Organization updated')
  update(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.updateOrganization.execute(
      new UpdateOrganizationCommand(actor, id, parseInput(UpdateOrganizationRequestSchema, body)),
    );
  }

  @Patch(':id/contact')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Contact details updated')
  contact(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.updateContact.execute(
      new UpdateOrganizationContactCommand(
        actor,
        id,
        parseInput(UpdateOrganizationContactRequestSchema, body),
      ),
    );
  }

  @Post(':id/verify')
  @HttpCode(200)
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Verification recorded')
  verify(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const { reference } = parseInput(VerifyOrganizationRequestSchema, body);
    return this.verifyOrganization.execute(new VerifyOrganizationCommand(actor, id, reference));
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Organization suspended')
  suspend(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const { reason } = parseInput(OrganizationStatusRequestSchema, body);
    return this.suspendOrganization.execute(new SuspendOrganizationCommand(actor, id, reason));
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Organization reactivated')
  reactivate(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const { reason } = parseInput(OrganizationStatusRequestSchema, body);
    return this.reactivateOrganization.execute(new ReactivateOrganizationCommand(actor, id, reason));
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Organization archived')
  archive(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    const { reason } = parseInput(OrganizationStatusRequestSchema, body);
    return this.archiveOrganization.execute(new ArchiveOrganizationCommand(actor, id, reason));
  }
}
