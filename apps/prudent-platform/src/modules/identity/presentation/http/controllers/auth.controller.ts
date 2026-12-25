import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  PasswordResetConfirmSchema,
  PasswordResetRequestSchema,
  type Session,
  SignInRequestSchema,
} from '@ark-prudent/contracts';
import type { Request } from 'express';
import { PLATFORM_CONFIG, type PlatformConfig } from '../../../../../config/config';
import { ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { SessionOnly } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { AuthService, type CallerInfo } from '../../../auth.service';
import { clientIp } from '../client-ip';
import type { RequestWithActor } from '../decorators/current-actor.decorator';
import { Public } from '../decorators/public.decorator';

@ApiTags('auth')
@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  /** Email and password. The token is for the PORTAL SERVER's encrypted cookie, never the browser. */
  @Post('sign-in')
  @HttpCode(200)
  @Public()
  @ResponseMessage('Signed in')
  signIn(@Body() body: unknown, @Req() req: Request): Promise<Session> {
    const input = parseInput(SignInRequestSchema, body);
    return this.auth.signIn(input.email, input.password, this.caller(req));
  }

  /** Revokes this session at once: the same token is refused on the next request. */
  @Post('sign-out')
  @HttpCode(200)
  @ApiBearerAuth()
  @SessionOnly()
  @ResponseMessage('Signed out')
  async signOut(@Req() req: Request & RequestWithActor): Promise<null> {
    await this.auth.signOut(req.sessionBearer!);
    return null;
  }

  /** Always the same answer, so it never reveals whether an email has an account. */
  @Post('password-reset')
  @HttpCode(200)
  @Public()
  @ResponseMessage('If an account exists for that email, we have sent a link to reset the password.')
  async requestReset(@Body() body: unknown, @Req() req: Request): Promise<null> {
    const input = parseInput(PasswordResetRequestSchema, body);
    await this.auth.requestPasswordReset(input.email, this.caller(req));
    return null;
  }

  /** Sets the new password, ends every session the account had, and uses the link up. */
  @Post('password-reset/confirm')
  @HttpCode(200)
  @Public()
  @ResponseMessage('Password updated. Sign in with your new password.')
  async confirmReset(@Body() body: unknown, @Req() req: Request): Promise<null> {
    const input = parseInput(PasswordResetConfirmSchema, body);
    await this.auth.confirmPasswordReset(input.token, input.password, this.caller(req));
    return null;
  }

  private caller(req: Request): CallerInfo {
    const ua = req.headers['user-agent'];
    return { ip: clientIp(req, this.config.PORTAL_KEYS), ...(ua ? { userAgent: ua } : {}) };
  }
}
