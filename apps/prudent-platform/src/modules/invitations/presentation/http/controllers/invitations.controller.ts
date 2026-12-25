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
import { InvitePersonCommand } from '../../../application/use-cases/commands/invite-person/invite-person.command';
import { InvitePersonHandler } from '../../../application/use-cases/commands/invite-person/invite-person.handler';
import { ResendInvitationCommand } from '../../../application/use-cases/commands/resend-invitation/resend-invitation.command';
import { ResendInvitationHandler } from '../../../application/use-cases/commands/resend-invitation/resend-invitation.handler';
import { RevokeInvitationCommand } from '../../../application/use-cases/commands/revoke-invitation/revoke-invitation.command';
import { RevokeInvitationHandler } from '../../../application/use-cases/commands/revoke-invitation/revoke-invitation.handler';
import { AcceptInvitationCommand } from '../../../application/use-cases/commands/accept-invitation/accept-invitation.command';
import { AcceptInvitationHandler } from '../../../application/use-cases/commands/accept-invitation/accept-invitation.handler';
import { ListInvitationsQuery } from '../../../application/use-cases/queries/list-invitations/list-invitations.query';
import { ListInvitationsHandler } from '../../../application/use-cases/queries/list-invitations/list-invitations.handler';
import { PreviewInvitationQuery } from '../../../application/use-cases/queries/preview-invitation/preview-invitation.query';
import { PreviewInvitationHandler } from '../../../application/use-cases/queries/preview-invitation/preview-invitation.handler';

/** Managing invitations: Prudent admins only. */
@ApiTags('invitations')
@ApiBearerAuth()
@Controller('v1/invitations')
export class InvitationsController {
  constructor(
    private readonly invitePerson: InvitePersonHandler,
    private readonly listInvitations: ListInvitationsHandler,
    private readonly resendInvitation: ResendInvitationHandler,
    private readonly revokeInvitation: RevokeInvitationHandler,
    private readonly previewInvitation: PreviewInvitationHandler,
    private readonly acceptInvitation: AcceptInvitationHandler,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  @Post()
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitation sent')
  create(@CurrentActor() actor: ActorContext, @Body() body: unknown): Promise<Invitation> {
    return this.invitePerson.execute(
      new InvitePersonCommand(actor, parseInput(CreateInvitationRequestSchema, body)),
    );
  }

  @Get()
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitations retrieved')
  async list(@CurrentActor() actor: ActorContext, @Query() query: unknown): Promise<Page<Invitation>> {
    const { status, ...paging } = parseInput(
      InvitationListQuerySchema.extend(PageQuerySchema.shape).strict(),
      query,
    );
    return paginate(
      await this.listInvitations.execute(new ListInvitationsQuery(actor, status)),
      (i) => i.id,
      paging,
    );
  }

  @Post(':id/resend')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitation resent')
  resend(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string): Promise<Invitation> {
    return this.resendInvitation.execute(new ResendInvitationCommand(actor, id));
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @RequireRoles('prudent_admin')
  @ResponseMessage('Invitation revoked')
  revoke(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string): Promise<Invitation> {
    return this.revokeInvitation.execute(new RevokeInvitationCommand(actor, id));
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
    return this.previewInvitation.execute(
      new PreviewInvitationQuery(parseInput(InvitationTokenQuerySchema, body).token, this.caller(req)),
    );
  }

  /** Sets the password, creates the account and membership, and signs the person in. */
  @Post('accept')
  @HttpCode(200)
  @Public()
  @ResponseMessage('Welcome. Your account is ready.')
  accept(@Body() body: unknown, @Req() req: Request): Promise<Session> {
    const input = parseInput(AcceptInvitationRequestSchema, body);
    return this.acceptInvitation.execute(
      new AcceptInvitationCommand(input.token, input.password, this.caller(req)),
    );
  }

  private caller(req: Request): CallerInfo {
    const ua = req.headers['user-agent'];
    return { ip: clientIp(req, this.config.PORTAL_KEYS), ...(ua ? { userAgent: ua } : {}) };
  }
}
