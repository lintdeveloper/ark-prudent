import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import {
  CreateReportRequestSchema,
  EVIDENCE_MAX_BYTES,
  EvidenceUploadFieldsSchema,
  PageQuerySchema,
  ReportListQuerySchema,
  PublishReportRequestSchema,
  REPORT_BODY_LIMIT_BYTES,
  ReturnReportRequestSchema,
  UpdateReportRequestSchema,
} from '@ark-prudent/contracts';
import type { Response } from 'express';
import { RawResponse, ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { DraftReportCommand } from '../../../application/use-cases/commands/draft-report/draft-report.command';
import { DraftReportHandler } from '../../../application/use-cases/commands/draft-report/draft-report.handler';
import { UpdateReportCommand } from '../../../application/use-cases/commands/update-report/update-report.command';
import { UpdateReportHandler } from '../../../application/use-cases/commands/update-report/update-report.handler';
import { SubmitReportCommand } from '../../../application/use-cases/commands/submit-report/submit-report.command';
import { SubmitReportHandler } from '../../../application/use-cases/commands/submit-report/submit-report.handler';
import { ReturnReportCommand } from '../../../application/use-cases/commands/return-report/return-report.command';
import { ReturnReportHandler } from '../../../application/use-cases/commands/return-report/return-report.handler';
import { PublishReportCommand } from '../../../application/use-cases/commands/publish-report/publish-report.command';
import { PublishReportHandler } from '../../../application/use-cases/commands/publish-report/publish-report.handler';
import { AttachEvidenceCommand } from '../../../application/use-cases/commands/attach-evidence/attach-evidence.command';
import { AttachEvidenceHandler } from '../../../application/use-cases/commands/attach-evidence/attach-evidence.handler';
import { ListReportsQuery } from '../../../application/use-cases/queries/list-reports/list-reports.query';
import { ListReportsHandler } from '../../../application/use-cases/queries/list-reports/list-reports.handler';
import { ListBookReportsQuery } from '../../../application/use-cases/queries/list-book-reports/list-book-reports.query';
import { ListBookReportsHandler } from '../../../application/use-cases/queries/list-book-reports/list-book-reports.handler';
import { GetReportQuery } from '../../../application/use-cases/queries/get-report/get-report.query';
import { GetReportHandler } from '../../../application/use-cases/queries/get-report/get-report.handler';
import { GetEvidenceContentQuery } from '../../../application/use-cases/queries/get-evidence-content/get-evidence-content.query';
import { GetEvidenceContentHandler } from '../../../application/use-cases/queries/get-evidence-content/get-evidence-content.handler';
import type { UploadedFile as Upload } from '../../../application/use-cases/commands/attach-evidence/attach-evidence.command';
import { BodyLimit, MultipartBody } from '../../../../../infrastructure/request-body';

const uuid = new ParseUUIDPipe({ version: undefined });
const EVERYONE = ['prudent_admin', 'prudent_analyst', 'prudent_verifier', 'investor', 'investee'] as const;

/**
 * Monitoring reports (ADR-026). Operators (admin, analyst) draft, edit, attach evidence and submit;
 * reviewers (admin, verifier) return or publish, never their own work. Investors and investees read
 * published reports on transactions they can see; drafts do not exist for them (404, not 403).
 */
@ApiTags('monitoring reports')
@ApiBearerAuth()
@Controller('v1')
export class MonitoringController {
  constructor(
    private readonly draftReport: DraftReportHandler,
    private readonly listReports: ListReportsHandler,
    private readonly listBookReports: ListBookReportsHandler,
    private readonly getReport: GetReportHandler,
    private readonly updateReport: UpdateReportHandler,
    private readonly attachEvidenceToReport: AttachEvidenceHandler,
    private readonly getEvidenceContent: GetEvidenceContentHandler,
    private readonly submitReport: SubmitReportHandler,
    private readonly returnReport: ReturnReportHandler,
    private readonly publishReport: PublishReportHandler,
  ) {}

  @Post('transactions/:id/reports')
  @BodyLimit(REPORT_BODY_LIMIT_BYTES)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Report drafted')
  create(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.draftReport.execute(
      new DraftReportCommand(actor, id, parseInput(CreateReportRequestSchema, body)),
    );
  }

  @Get('reports')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Reports retrieved')
  async listBook(@CurrentActor() actor: ActorContext, @Query() query: unknown) {
    const { status, transactionId, ...paging } = parseInput(
      ReportListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return this.listBookReports.execute(new ListBookReportsQuery(actor, { status, transactionId }, paging));
  }

  @Get('transactions/:id/reports')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Reports retrieved')
  async list(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Query() query: unknown) {
    return this.listReports.execute(
      new ListReportsQuery(actor, id, parseInput(PageQuerySchema.strict(), query)),
    );
  }

  @Get('reports/:id')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Report retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.getReport.execute(new GetReportQuery(actor, id));
  }

  @Patch('reports/:id')
  @BodyLimit(REPORT_BODY_LIMIT_BYTES)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Report updated')
  update(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.updateReport.execute(
      new UpdateReportCommand(actor, id, parseInput(UpdateReportRequestSchema, body)),
    );
  }

  @Post('reports/:id/evidence')
  @MultipartBody()
  @HttpCode(201)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      // Browsers send file names as UTF-8; without this busboy decodes them as Latin-1 (mojibake).
      defParamCharset: 'utf8',
      limits: { fileSize: EVIDENCE_MAX_BYTES, files: 1, fields: 10 },
    }),
  )
  @ResponseMessage('Evidence uploaded')
  attachEvidence(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @UploadedFile() file: Upload | undefined,
    @Body() body: unknown,
  ) {
    return this.attachEvidenceToReport.execute(
      new AttachEvidenceCommand(
        actor,
        id,
        file,
        parseInput(EvidenceUploadFieldsSchema, { ...(body as object) }),
      ),
    );
  }

  /** The file itself. Always a download, never rendered inline, and never cached by a shared cache. */
  @Get('reports/:id/evidence/:evidenceId/content')
  @RequireRoles(...EVERYONE)
  @RawResponse()
  async evidenceContent(
    @CurrentActor() actor: ActorContext,
    @Param('id', uuid) id: string,
    @Param('evidenceId', uuid) evidenceId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.getEvidenceContent.execute(new GetEvidenceContentQuery(actor, id, evidenceId));
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(file.bytes);
  }

  @Post('reports/:id/submit')
  @HttpCode(200)
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Report submitted for review')
  submit(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.submitReport.execute(new SubmitReportCommand(actor, id));
  }

  @Post('reports/:id/return')
  @HttpCode(200)
  @RequireRoles('prudent_admin', 'prudent_verifier')
  @ResponseMessage('Report returned to draft')
  returnToDraft(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.returnReport.execute(
      new ReturnReportCommand(actor, id, parseInput(ReturnReportRequestSchema, body)),
    );
  }

  @Post('reports/:id/publish')
  @HttpCode(200)
  @RequireRoles('prudent_admin', 'prudent_verifier')
  @ResponseMessage('Report published')
  publish(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.publishReport.execute(
      new PublishReportCommand(actor, id, parseInput(PublishReportRequestSchema, body).issuesFound),
    );
  }
}
