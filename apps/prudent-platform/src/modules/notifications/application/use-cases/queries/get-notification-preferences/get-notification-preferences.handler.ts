import { Injectable } from '@nestjs/common';
import type { NotificationPreferences } from '@ark-prudent/contracts';
import type { IUseCase } from '../../../../../../application/ports/use-case.interface';
import { MembershipService } from '../../../../../organizations/application/membership.service';
import {
  actAsPerson,
  readOwnPreferences,
} from '../../../../infrastructure/persistence/notification-preferences';
import { GetNotificationPreferencesQuery } from './get-notification-preferences.query';

/** The caller's own email preferences (ADR-041). Everything is off until the person turns it on. */
@Injectable()
export class GetNotificationPreferencesHandler implements IUseCase<
  GetNotificationPreferencesQuery,
  NotificationPreferences
> {
  constructor(private readonly membership: MembershipService) {}

  execute({ actor }: GetNotificationPreferencesQuery): Promise<NotificationPreferences> {
    return this.membership.asMember(actor, async (tx, { member }) => {
      await actAsPerson(tx, member.userId);
      return readOwnPreferences(tx, member.userId);
    });
  }
}
