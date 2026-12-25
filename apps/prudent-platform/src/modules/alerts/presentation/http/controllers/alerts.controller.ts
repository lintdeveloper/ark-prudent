import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import {
  AcknowledgeAlertRequestSchema,
  AlertListQuerySchema,
  CompleteRecommendationRequestSchema,
  CreateRecommendationRequestSchema,
  PageQuerySchema,
  ResolveAlertRequestSchema,
  RespondToRecommendationRequestSchema,
  WithdrawRecommendationRequestSchema,
} from '@ark-prudent/contracts';
import { ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { AlertsService } from '../../../alerts.service';

const uuid = new ParseUUIDPipe({ version: undefined });
const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;
const STAFF = ['prudent_admin', 'prudent_analyst', 'prudent_verifier'] as const;
const OPERATORS = ['prudent_admin', 'prudent_analyst'] as const;

/**
 * Risk alerts and recommendations (ADR-027). Alerts are raised by publishing a report, never by a
 * request. Prudent staff acknowledge and resolve them; both parties to a transaction read them.
 */
@ApiTags('risk alerts and recommendations')
@ApiBearerAuth()
@Controller('v1')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get('alerts')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Alerts retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const { status, ...paging } = parseInput(
      AlertListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return paginate(await this.alerts.list(actor, status), (a) => a.id, paging);
  }

  @Get('alerts/:id')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Alert retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.alerts.get(actor, id);
  }

  @Get('transactions/:id/alerts')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Alerts retrieved')
  async forTransaction(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.alerts.listForTransaction(actor, id), (a) => a.id, paging);
  }

  @Post('alerts/:id/acknowledge')
  @HttpCode(200)
  @RequireRoles(...STAFF)
  @ResponseMessage('Alert acknowledged')
  acknowledge(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.alerts.acknowledge(actor, id, parseInput(AcknowledgeAlertRequestSchema, body ?? {}).note);
  }

  @Post('alerts/:id/resolve')
  @HttpCode(200)
  @RequireRoles(...STAFF)
  @ResponseMessage('Alert resolved')
  resolve(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.alerts.resolve(actor, id, parseInput(ResolveAlertRequestSchema, body).reason);
  }

  @Post('transactions/:id/recommendations')
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Recommendation recorded')
  create(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.alerts.createRecommendation(actor, id, parseInput(CreateRecommendationRequestSchema, body));
  }

  @Get('transactions/:id/recommendations')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Recommendations retrieved')
  async recommendations(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.alerts.listRecommendations(actor, id), (r) => r.id, paging);
  }

  @Post('recommendations/:id/response')
  @HttpCode(200)
  @RequireRoles('investee')
  @ResponseMessage('Response recorded')
  respond(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.alerts.respond(actor, id, parseInput(RespondToRecommendationRequestSchema, body).response);
  }

  @Post('recommendations/:id/complete')
  @HttpCode(200)
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Recommendation completed')
  complete(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.alerts.complete(actor, id, parseInput(CompleteRecommendationRequestSchema, body).note);
  }

  @Post('recommendations/:id/withdraw')
  @HttpCode(200)
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Recommendation withdrawn')
  withdraw(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.alerts.withdraw(actor, id, parseInput(WithdrawRecommendationRequestSchema, body).reason);
  }
}
