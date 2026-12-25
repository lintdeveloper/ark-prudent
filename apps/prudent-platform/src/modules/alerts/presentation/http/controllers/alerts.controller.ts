import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import {
  AcknowledgeAlertRequestSchema,
  AlertListQuerySchema,
  CompleteRecommendationRequestSchema,
  CreateRecommendationRequestSchema,
  PageQuerySchema,
  RaiseAlertRequestSchema,
  RecommendationListQuerySchema,
  ResolveAlertRequestSchema,
  RespondToRecommendationRequestSchema,
  WithdrawRecommendationRequestSchema,
} from '@ark-prudent/contracts';
import { ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { AcknowledgeAlertCommand } from '../../../application/use-cases/commands/acknowledge-alert/acknowledge-alert.command';
import { AcknowledgeAlertHandler } from '../../../application/use-cases/commands/acknowledge-alert/acknowledge-alert.handler';
import { EvaluateAlertRulesCommand } from '../../../application/use-cases/commands/evaluate-alert-rules/evaluate-alert-rules.command';
import { EvaluateAlertRulesHandler } from '../../../application/use-cases/commands/evaluate-alert-rules/evaluate-alert-rules.handler';
import { RaiseAlertCommand } from '../../../application/use-cases/commands/raise-alert/raise-alert.command';
import { RaiseAlertHandler } from '../../../application/use-cases/commands/raise-alert/raise-alert.handler';
import { todayUtc } from '../../../../../application/clock';
import { CompleteRecommendationCommand } from '../../../application/use-cases/commands/complete-recommendation/complete-recommendation.command';
import { CompleteRecommendationHandler } from '../../../application/use-cases/commands/complete-recommendation/complete-recommendation.handler';
import { RecordRecommendationCommand } from '../../../application/use-cases/commands/record-recommendation/record-recommendation.command';
import { RecordRecommendationHandler } from '../../../application/use-cases/commands/record-recommendation/record-recommendation.handler';
import { ResolveAlertCommand } from '../../../application/use-cases/commands/resolve-alert/resolve-alert.command';
import { ResolveAlertHandler } from '../../../application/use-cases/commands/resolve-alert/resolve-alert.handler';
import { RespondToRecommendationCommand } from '../../../application/use-cases/commands/respond-to-recommendation/respond-to-recommendation.command';
import { RespondToRecommendationHandler } from '../../../application/use-cases/commands/respond-to-recommendation/respond-to-recommendation.handler';
import { WithdrawRecommendationCommand } from '../../../application/use-cases/commands/withdraw-recommendation/withdraw-recommendation.command';
import { WithdrawRecommendationHandler } from '../../../application/use-cases/commands/withdraw-recommendation/withdraw-recommendation.handler';
import { GetAlertQuery } from '../../../application/use-cases/queries/get-alert/get-alert.query';
import { GetAlertHandler } from '../../../application/use-cases/queries/get-alert/get-alert.handler';
import { ListAlertsQuery } from '../../../application/use-cases/queries/list-alerts/list-alerts.query';
import { ListAlertsHandler } from '../../../application/use-cases/queries/list-alerts/list-alerts.handler';
import { ListRecommendationsQuery } from '../../../application/use-cases/queries/list-recommendations/list-recommendations.query';
import { ListRecommendationsHandler } from '../../../application/use-cases/queries/list-recommendations/list-recommendations.handler';
import { ListBookRecommendationsQuery } from '../../../application/use-cases/queries/list-book-recommendations/list-book-recommendations.query';
import { ListBookRecommendationsHandler } from '../../../application/use-cases/queries/list-book-recommendations/list-book-recommendations.handler';
import { ListTransactionAlertsQuery } from '../../../application/use-cases/queries/list-transaction-alerts/list-transaction-alerts.query';
import { ListTransactionAlertsHandler } from '../../../application/use-cases/queries/list-transaction-alerts/list-transaction-alerts.handler';

const uuid = new ParseUUIDPipe({ version: undefined });
const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;
const STAFF = ['prudent_admin', 'prudent_analyst', 'prudent_verifier'] as const;
const OPERATORS = ['prudent_admin', 'prudent_analyst'] as const;

/**
 * Risk alerts and recommendations (ADR-027, ADR-032). The rules raise alerts — a published report,
 * the scheduled price and milestone checks — and Prudent's operators raise one by hand from what
 * they saw. Prudent staff acknowledge and resolve them; both parties to a transaction read them.
 */
@ApiTags('risk alerts and recommendations')
@ApiBearerAuth()
@Controller('v1')
export class AlertsController {
  constructor(
    private readonly listAlerts: ListAlertsHandler,
    private readonly getAlert: GetAlertHandler,
    private readonly listTransactionAlerts: ListTransactionAlertsHandler,
    private readonly acknowledgeAlert: AcknowledgeAlertHandler,
    private readonly resolveAlert: ResolveAlertHandler,
    private readonly recordRecommendation: RecordRecommendationHandler,
    private readonly listRecommendations: ListRecommendationsHandler,
    private readonly listBook: ListBookRecommendationsHandler,
    private readonly respondToRecommendation: RespondToRecommendationHandler,
    private readonly completeRecommendation: CompleteRecommendationHandler,
    private readonly withdrawRecommendation: WithdrawRecommendationHandler,
    private readonly raiseAlert: RaiseAlertHandler,
    private readonly evaluateRules: EvaluateAlertRulesHandler,
  ) {}

  @Get('alerts')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Alerts retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const { status, rule, ...paging } = parseInput(
      AlertListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return paginate(
      await this.listAlerts.execute(new ListAlertsQuery(actor, status, rule)),
      (a) => a.id,
      paging,
    );
  }

  @Get('alerts/:id')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Alert retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.getAlert.execute(new GetAlertQuery(actor, id));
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
    return paginate(
      await this.listTransactionAlerts.execute(new ListTransactionAlertsQuery(actor, id)),
      (a) => a.id,
      paging,
    );
  }

  @Post('transactions/:id/alerts')
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Alert raised')
  raise(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.raiseAlert.execute(
      new RaiseAlertCommand(actor, id, parseInput(RaiseAlertRequestSchema, body)),
    );
  }

  /** Runs the scheduled rules now, for the caller's tenant; the schedule runs them for every tenant. */
  @Post('alerts/evaluate')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Alert rules evaluated')
  async evaluate(@CurrentActor() actor: ActorContext) {
    return this.evaluateRules.execute(new EvaluateAlertRulesCommand(actor.tenantId, todayUtc(), actor));
  }

  @Post('alerts/:id/acknowledge')
  @HttpCode(200)
  @RequireRoles(...STAFF)
  @ResponseMessage('Alert acknowledged')
  acknowledge(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.acknowledgeAlert.execute(
      new AcknowledgeAlertCommand(actor, id, parseInput(AcknowledgeAlertRequestSchema, body ?? {}).note),
    );
  }

  @Post('alerts/:id/resolve')
  @HttpCode(200)
  @RequireRoles(...STAFF)
  @ResponseMessage('Alert resolved')
  resolve(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.resolveAlert.execute(
      new ResolveAlertCommand(actor, id, parseInput(ResolveAlertRequestSchema, body).reason),
    );
  }

  @Get('recommendations')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Recommendations retrieved')
  async listBookRecommendations(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const { status, overdue, responsibleParty, transactionId, ...paging } = parseInput(
      RecommendationListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return paginate(
      await this.listBook.execute(
        new ListBookRecommendationsQuery(actor, { status, overdue, responsibleParty, transactionId }),
      ),
      (r) => r.id,
      paging,
    );
  }

  @Post('transactions/:id/recommendations')
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Recommendation recorded')
  create(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.recordRecommendation.execute(
      new RecordRecommendationCommand(actor, id, parseInput(CreateRecommendationRequestSchema, body)),
    );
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
    return paginate(
      await this.listRecommendations.execute(new ListRecommendationsQuery(actor, id)),
      (r) => r.id,
      paging,
    );
  }

  @Post('recommendations/:id/response')
  @HttpCode(200)
  @RequireRoles('investee')
  @ResponseMessage('Response recorded')
  respond(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.respondToRecommendation.execute(
      new RespondToRecommendationCommand(
        actor,
        id,
        parseInput(RespondToRecommendationRequestSchema, body).response,
      ),
    );
  }

  @Post('recommendations/:id/complete')
  @HttpCode(200)
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Recommendation completed')
  complete(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.completeRecommendation.execute(
      new CompleteRecommendationCommand(
        actor,
        id,
        parseInput(CompleteRecommendationRequestSchema, body).note,
      ),
    );
  }

  @Post('recommendations/:id/withdraw')
  @HttpCode(200)
  @RequireRoles(...OPERATORS)
  @ResponseMessage('Recommendation withdrawn')
  withdraw(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.withdrawRecommendation.execute(
      new WithdrawRecommendationCommand(
        actor,
        id,
        parseInput(WithdrawRecommendationRequestSchema, body).reason,
      ),
    );
  }
}
