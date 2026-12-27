import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { UpdateNotificationPreferencesHandler } from './application/use-cases/commands/update-notification-preferences/update-notification-preferences.handler';
import { GetNotificationPreferencesHandler } from './application/use-cases/queries/get-notification-preferences/get-notification-preferences.handler';
import { NotificationPreferencesController } from './presentation/http/controllers/notification-preferences.controller';

/** A person's own email preferences (ADR-041). The alert emails themselves are queued by AlertsModule. */
@Module({
  imports: [OrganizationsModule],
  controllers: [NotificationPreferencesController],
  providers: [GetNotificationPreferencesHandler, UpdateNotificationPreferencesHandler],
})
export class NotificationsModule {}
