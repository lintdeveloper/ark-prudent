import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import {
  AcceptInvitationRequestSchema,
  CreateInvitationRequestSchema,
  type Invitation,
  InvitationListQuerySchema,
  type InvitationPreview,
  InvitationTokenQuerySchema,
  PageQuerySchema,
  type Session,
} from '@ark-prudent/contracts';
import type { Request } from 'express';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../config/config';
import { type Page, ResponseMessage, paginate } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { RequireRoles } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import type { CallerInfo } from '../../../../identity/application/session-issuer.service';
import { clientIp } from '../../../../identity/presentation/http/client-ip';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { Public } from '../../../../identity/presentation/http/decorators/public.decorator';
import { InvitationsService } from '../../../invitations.service';

/** Managing invitations: Prudent admins only. */
@ApiTags('invitations')
@ApiBearerAuth()
@Controller('v1/invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  @Post()
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitation sent')
  create(@CurrentActor() actor: ActorContext, @Body() body: unknown): Promise<Invitation> {
    return this.invitations.create(actor, parseInput(CreateInvitationRequestSchema, body));
  }

  @Get()
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitations retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown): Promise<Page<Invitation>> {
    const { status, ...paging } = parseInput(
      InvitationListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return paginate(await this.invitations.list(actor, status), (i) => i.id, paging);
  }

  @Post(':id/resend')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitation resent')
  resend(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string): Promise<Invitation> {
    return this.invitations.resend(actor, id);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitation revoked')
  revoke(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string): Promise<Invitation> {
    return this.invitations.revoke(actor, id);
  }

  /**
   * What the set-password page shows. A POST, not `GET ?token=`, so the link token never appears in a
   * URL that access logs, proxies or browser history would keep.
   */
  @Post('lookup')
  @HttpCode(200)
  @Public()
  @ResponseMessage('Invitation found')
  lookup(@Body() body: unknown, @Req() req: Request): Promise<InvitationPreview> {
    return this.invitations.preview(parseInput(InvitationTokenQuerySchema, body).token, this.caller(req));
  }

  /** Sets the password, creates the account and membership, and signs the person in. */
  @Post('accept')
  @HttpCode(200)
  @Public()
  @ResponseMessage('Welcome. Your account is ready.')
  accept(@Body() body: unknown, @Req() req: Request): Promise<Session> {
    const input = parseInput(AcceptInvitationRequestSchema, body);
    return this.invitations.accept(input.token, input.password, this.caller(req));
  }

  private caller(req: Request): CallerInfo {
    const ua = req.headers['user-agent'];
    return { ip: clientIp(req, this.config.PORTAL_KEYS), ...(ua ? { userAgent: ua } : {}) };
  }
}
