import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@ark-prudent/auth';
import { UpdateNotificationPreferencesRequestSchema } from '@ark-prudent/contracts';
import { ResponseMessage } from '../../../../../infrastructure/response-envelope';
import { parseInput } from '../../../../../infrastructure/validation';
import { AnyAuthenticated } from '../../../../authorization/presentation/http/decorators/require-roles.decorator';
import { CurrentActor } from '../../../../identity/presentation/http/decorators/current-actor.decorator';
import { UpdateNotificationPreferencesCommand } from '../../../application/use-cases/commands/update-notification-preferences/update-notification-preferences.command';
import { UpdateNotificationPreferencesHandler } from '../../../application/use-cases/commands/update-notification-preferences/update-notification-preferences.handler';
import { GetNotificationPreferencesQuery } from '../../../application/use-cases/queries/get-notification-preferences/get-notification-preferences.query';
import { GetNotificationPreferencesHandler } from '../../../application/use-cases/queries/get-notification-preferences/get-notification-preferences.handler';

/** The caller's own email preferences (ADR-041): every member, for themselves only. */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('v1/me/notifications')
export class NotificationPreferencesController {
  constructor(
    private readonly getPreferences: GetNotificationPreferencesHandler,
    private readonly updatePreferences: UpdateNotificationPreferencesHandler,
  ) {}

  @Get()
  @AnyAuthenticated()
  @ResponseMessage('Notification preferences retrieved')
  get(@CurrentActor() actor: ActorContext) {
    return this.getPreferences.execute(new GetNotificationPreferencesQuery(actor));
  }

  @Patch()
  @AnyAuthenticated()
  @ResponseMessage('Notification preferences saved')
  update(@CurrentActor() actor: ActorContext, @Body() body: unknown) {
    return this.updatePreferences.execute(
      new UpdateNotificationPreferencesCommand(
        actor,
        parseInput(UpdateNotificationPreferencesRequestSchema, body),
      ),
    );
  }
}
