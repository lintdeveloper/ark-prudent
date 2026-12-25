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
  PublishReportRequestSchema,
  ReturnReportRequestSchema,
  UpdateReportRequestSchema,
} from '@ark-prudent/contracts';
import type { Response } from 'express';
import { RawResponse, ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { MonitoringService, type UploadedFile as Upload } from '../../../monitoring.service';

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
  constructor(private readonly monitoring: MonitoringService) {}

  @Post('transactions/:id/reports')
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Report drafted')
  create(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.monitoring.create(actor, id, parseInput(CreateReportRequestSchema, body));
  }

  @Get('transactions/:id/reports')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Reports retrieved')
  async list(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Query() query: unknown) {
    const paging = parseInput(PageQuerySchema.strict(), query);
    return paginate(await this.monitoring.list(actor, id), (r) => r.id, paging);
  }

  @Get('reports/:id')
  @RequireRoles(...EVERYONE)
  @ResponseMessage('Report retrieved')
  get(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string) {
    return this.monitoring.get(actor, id);
  }

  @Patch('reports/:id')
  @RequireRoles('prudent_admin', 'prudent_analyst')
  @ResponseMessage('Report updated')
  update(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.monitoring.update(actor, id, parseInput(UpdateReportRequestSchema, body));
  }

  @Post('reports/:id/evidence')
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
    return this.monitoring.attachEvidence(
      actor,
      id,
      file,
      parseInput(EvidenceUploadFieldsSchema, { ...(body as object) }),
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
    const file = await this.monitoring.evidenceContent(actor, id, evidenceId);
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
    return this.monitoring.submit(actor, id);
  }

  @Post('reports/:id/return')
  @HttpCode(200)
  @RequireRoles('prudent_admin', 'prudent_verifier')
  @ResponseMessage('Report returned to draft')
  returnToDraft(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.monitoring.returnToDraft(actor, id, parseInput(ReturnReportRequestSchema, body));
  }

  @Post('reports/:id/publish')
  @HttpCode(200)
  @RequireRoles('prudent_admin', 'prudent_verifier')
  @ResponseMessage('Report published')
  publish(@CurrentActor() actor: ActorContext, @Param('id', uuid) id: string, @Body() body: unknown) {
    return this.monitoring.publish(actor, id, parseInput(PublishReportRequestSchema, body).issuesFound);
  }
}
