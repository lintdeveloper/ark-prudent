import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { AUDIT_EXPORT_CONTENT_TYPE, AuditListQuerySchema, PageQuerySchema } from '@ark-prudent/contracts';
import type { Response } from 'express';
import { Page, RawResponse, ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { ExportAuditTrailCommand } from '../../../application/use-cases/commands/export-audit-trail/export-audit-trail.command';
import { ExportAuditTrailHandler } from '../../../application/use-cases/commands/export-audit-trail/export-audit-trail.handler';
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
    private readonly exportAudit: ExportAuditTrailHandler,
  ) {}

  @Get('transactions/:id/activity')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Activity retrieved')
  async transactionActivity(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ) {
    return this.activity.execute(
      new GetTransactionActivityQuery(actor, id, parseInput(PageQuerySchema.strict(), query)),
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

  /**
   * The whole trail and its seals as a JSON Lines file an auditor verifies offline (ADR-042). A POST
   * because it writes: the export is recorded in the trail it exports. A download, not an envelope,
   * like evidence content; never cached by a shared cache.
   */
  @Post('audit/export')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @RawResponse()
  async export(@CurrentActor() actor: ActorContext, @Res({ passthrough: true }) res: Response) {
    const file = await this.exportAudit.execute(new ExportAuditTrailCommand(actor));
    res.setHeader('Content-Type', AUDIT_EXPORT_CONTENT_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(Buffer.from(file.body, 'utf8'));
  }
}
