import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import {
  AchieveMilestoneRequestSchema,
  CancelMilestoneRequestSchema,
  CreateMilestoneRequestSchema,
  MilestoneListQuerySchema,
  PageQuerySchema,
  UpdateMilestoneRequestSchema,
} from '@ark-prudent/contracts';
import { ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { AchieveMilestoneCommand } from '../../../application/use-cases/commands/achieve-milestone/achieve-milestone.command';
import { AchieveMilestoneHandler } from '../../../application/use-cases/commands/achieve-milestone/achieve-milestone.handler';
import { CancelMilestoneCommand } from '../../../application/use-cases/commands/cancel-milestone/cancel-milestone.command';
import { CancelMilestoneHandler } from '../../../application/use-cases/commands/cancel-milestone/cancel-milestone.handler';
import { ReviseMilestoneCommand } from '../../../application/use-cases/commands/revise-milestone/revise-milestone.command';
import { ReviseMilestoneHandler } from '../../../application/use-cases/commands/revise-milestone/revise-milestone.handler';
import { SetMilestoneCommand } from '../../../application/use-cases/commands/set-milestone/set-milestone.command';
import { SetMilestoneHandler } from '../../../application/use-cases/commands/set-milestone/set-milestone.handler';
import { GetMilestoneHandler } from '../../../application/use-cases/queries/get-milestone/get-milestone.handler';
import { GetMilestoneQuery } from '../../../application/use-cases/queries/get-milestone/get-milestone.query';
import { ListMilestonesHandler } from '../../../application/use-cases/queries/list-milestones/list-milestones.handler';
import { ListMilestonesQuery } from '../../../application/use-cases/queries/list-milestones/list-milestones.query';
import { ListTransactionMilestonesHandler } from '../../../application/use-cases/queries/list-transaction-milestones/list-transaction-milestones.handler';
import { ListTransactionMilestonesQuery } from '../../../application/use-cases/queries/list-transaction-milestones/list-transaction-milestones.query';

const uuid = new ParseUUIDPipe({ version: undefined });
const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;
const OPERATORS = ['prudent_admin', 'prudent_analyst'] as const;

/**
 * Milestones (ADR-030). Prudent operators set, revise, confirm and cancel them; everyone who can
 * see the transaction sees them, with progress computed from verified figures only.
 */
@ApiTags('milestones')
@ApiBearerAuth()
@Controller('v1')
export class MilestonesController {
  constructor(
    private readonly setMilestone: SetMilestoneHandler,
    private readonly listTransactionMilestones: ListTransactionMilestonesHandler,
    private readonly listMilestones: ListMilestonesHandler,
    private readonly getMilestone: GetMilestoneHandler,
    private readonly reviseMilestone: ReviseMilestoneHandler,
    private readonly achieveMilestone: AchieveMilestoneHandler,
    private readonly cancelMilestone: CancelMilestoneHandler,
  ) {}

  @Post('transactions/:id/milestones')
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Milestone set')
  create(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.setMilestone.execute(
      new SetMilestoneCommand(actor, id, parseInput(CreateMilestoneRequestSchema, body)),
    );
  }

  @Get('transactions/:id/milestones')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Milestones retrieved')
  async listForTransaction(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(
      await this.listTransactionMilestones.execute(new ListTransactionMilestonesQuery(actor, id)),
      (m) => m.id,
      paging,
    );
  }

  @Get('milestones')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Milestones retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const { status, kind, ...paging } = parseInput(
      MilestoneListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return paginate(
      await this.listMilestones.execute(new ListMilestonesQuery(actor, { status, kind })),
      (m) => m.id,
      paging,
    );
  }

  @Get('milestones/:id')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Milestone retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.getMilestone.execute(new GetMilestoneQuery(actor, id));
  }

  @Patch('milestones/:id')
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Milestone revised')
  revise(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.reviseMilestone.execute(
      new ReviseMilestoneCommand(actor, id, parseInput(UpdateMilestoneRequestSchema, body)),
    );
  }

  @Post('milestones/:id/achieve')
  @HttpCode(200)
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Milestone confirmed')
  achieve(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.achieveMilestone.execute(
      new AchieveMilestoneCommand(actor, id, parseInput(AchieveMilestoneRequestSchema, body)),
    );
  }

  @Post('milestones/:id/cancel')
  @HttpCode(200)
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Milestone cancelled')
  cancel(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.cancelMilestone.execute(
      new CancelMilestoneCommand(actor, id, parseInput(CancelMilestoneRequestSchema, body).reason),
    );
  }
}
