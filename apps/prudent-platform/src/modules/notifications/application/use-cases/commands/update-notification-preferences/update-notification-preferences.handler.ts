import { Injectable } from '@nestjs/common';
import type { NotificationPreferences } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import {
  actAsPerson,
  writeOwnPreferences,
} from '../../../../infrastructure/persistence/notification-preferences';
import { UpdateNotificationPreferencesCommand } from './update-notification-preferences.command';

/**
 * A person turns alert emails on or off for THEMSELVES (ADR-041). The person is the caller's
 * resolved membership, never an id in the request, and the row policy refuses any other row.
 */
@Injectable()
export class UpdateNotificationPreferencesHandler implements IUseCase<
  UpdateNotificationPreferencesCommand,
  NotificationPreferences
> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor, input }: UpdateNotificationPreferencesCommand): Promise<NotificationPreferences> {
    return this.membership.asMember(actor, async (tx, { member, scope }) => {
      await actAsPerson(tx, member.userId);
      return writeOwnPreferences(tx, scope.tenantId, member.userId, { alertEmails: input.alertEmails });
    });
  }
}
