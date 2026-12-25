import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { AuditListQuerySchema, PageQuerySchema } from '@ark-prudent/contracts';
import { Page, ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { GetTransactionActivityQuery } from '../../../application/use-cases/queries/get-transaction-activity/get-transaction-activity.query';
import { GetTransactionActivityHandler } from '../../../application/use-cases/queries/get-transaction-activity/get-transaction-activity.handler';
import { ListAuditEntriesQuery } from '../../../application/use-cases/queries/list-audit-entries/list-audit-entries.query';
import { ListAuditEntriesHandler } from '../../../application/use-cases/queries/list-audit-entries/list-audit-entries.handler';
import { VerifyAuditTrailQuery } from '../../../application/use-cases/queries/verify-audit-trail/verify-audit-trail.query';
import { VerifyAuditTrailHandler } from '../../../application/use-cases/queries/verify-audit-trail/verify-audit-trail.handler';

const uuid = new ParseUUIDPipe({ version: undefined });
const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;

@ApiTags('activity and audit')
@ApiBearerAuth()
@Controller('v1')
export class ActivityController {
  constructor(
    private readonly activity: GetTransactionActivityHandler,
    private readonly auditEntries: ListAuditEntriesHandler,
    private readonly verifyAudit: VerifyAuditTrailHandler,
  ) {}

  @Get('transactions/:id/activity')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Activity retrieved')
  async transactionActivity(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(
      await this.activity.execute(new GetTransactionActivityQuery(actor, id)),
      (e) => e.seq,
      paging,
    );
  }

  @Get('audit')
  @RequireRoles('prudent_admin')
  @ResponseMessage('Audit trail retrieved')
  async audit(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const { cursor, perPage, type } = parseInput(AuditListQuerySchema, query);
    const { entries, more } = await this.auditEntries.execute(
      new ListAuditEntriesQuery(actor, { afterSeq: BigInt(cursor ?? '0'), perPage, type }),
    );
    return new Page(entries, { perPage, nextCursor: more ? entries[entries.length - 1]!.seq : null });
  }

  @Get('audit/verify')
  @RequireRoles('prudent_admin')
  @ResponseMessage('Audit trail verified')
  verify(@CurrentActor() actor: ActorContext) {
    return this.verifyAudit.execute(new VerifyAuditTrailQuery(actor));
  }
}
