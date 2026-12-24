import { EMAIL_EVENT_TYPES, EmailRequestedPayloadSchema } from '@ark-prudent/contracts';
import type { EventConsumer } from '../outbox/event-handlers';
import { buildEmail, type EmailMessage } from './email-messages';

export type Mailer = { send(message: EmailMessage): Promise<void> };

/**
 * Sends the emails the API queued (invitations, password resets), then REMOVES the link from the
 * stored event in the same transaction as the inbox receipt. The link carries a live credential; once
 * it is in the recipient's mailbox there is no reason for our database to keep a copy.
 *
 * Delivery is at-least-once: if the transaction fails after the mail server accepted the message,
 * the email is sent again on retry. A duplicate email is the safe failure; a lost invitation is not.
 */
export function emailConsumers(mailer: Mailer): EventConsumer[] {
  return Object.values(EMAIL_EVENT_TYPES).map((eventType) => ({
    name: `email:${eventType}`,
    eventType,
    async handle(event, tx) {
      const payload = EmailRequestedPayloadSchema.parse(event.payload);
      await mailer.send(buildEmail(eventType, payload));
      await tx.$executeRaw`
        UPDATE outbox_events SET envelope = envelope #- '{payload,link}' WHERE id = ${event.id}::uuid`;
    },
  }));
}
