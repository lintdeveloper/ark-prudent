import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { DevTokenIssuer } from '@ark-prudent/auth';
import { ProblemCode } from '@ark-prudent/contracts';
import { ProblemException } from '../../../infrastructure/problem-details.filter';
import { Public } from '../public.decorator';
import { DEV_TOKEN_ISSUER_PROVIDER } from './dev-auth.tokens';
import { DEV_DEFAULT_TENANT_ID, DevTokenRequestSchema } from './dev-token-request';

/**
 * DEVELOPMENT ONLY. Registered only when DEV_AUTH_ENABLED=true AND APP_ENV is development or test
 * (config refuses to boot otherwise), so staging and production do not serve this route at all.
 */
@ApiTags('development only')
@Controller('dev/auth')
export class DevAuthController {
  constructor(@Inject(DEV_TOKEN_ISSUER_PROVIDER) private readonly issuer: DevTokenIssuer) {}

  @Post('token')
  @Public()
  @HttpCode(200)
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        tenantId: { type: 'string', format: 'uuid', default: DEV_DEFAULT_TENANT_ID },
        subject: { type: 'string', default: 'dev-user' },
        actorKind: { type: 'string', enum: ['user', 'service', 'agent'], default: 'user' },
        roles: { type: 'array', items: { type: 'string' }, default: ['platform_admin'] },
        actingAgent: { type: 'string' },
        expiresInSeconds: { type: 'integer', minimum: 60, maximum: 86400, default: 3600 },
      },
    },
  })
  @ApiOkResponse({ description: 'A bearer token trusted by this API process until it restarts' })
  async issue(@Body() body: unknown) {
    const parsed = DevTokenRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ProblemException(
        400,
        ProblemCode.ValidationFailed,
        'Invalid dev token request',
        parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
      );
    }
    const r = parsed.data;
    const accessToken = await this.issuer.issue({
      tenantId: r.tenantId,
      subject: r.subject,
      actorKind: r.actorKind,
      roles: r.roles,
      ...(r.actingAgent ? { actingAgent: r.actingAgent } : {}),
      audience: 'prudent-platform',
      expiresInSeconds: r.expiresInSeconds,
    });
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: r.expiresInSeconds,
      issuer: this.issuer.issuer,
      claims: {
        sub: r.subject,
        tenant_id: r.tenantId,
        actor_kind: r.actorKind,
        roles: r.roles,
        act: r.actingAgent ? { sub: r.actingAgent } : null,
      },
    };
  }
}
