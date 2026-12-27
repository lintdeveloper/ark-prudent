import {
  ALERT_EMAIL_EVENT_TYPE,
  AlertEmailRequestedPayloadSchema,
  EMAIL_EVENT_TYPES,
  EmailRequestedPayloadSchema,
} from '@ark-prudent/contracts';
import type { EventConsumer } from '../outbox/event-handlers';
import { buildAlertEmail, buildEmail, type EmailMessage } from './email-messages';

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
  return [...linkEmailConsumers(mailer), alertEmailConsumer(mailer)];
}

function linkEmailConsumers(mailer: Mailer): EventConsumer[] {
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

/**
 * A risk alert, to one person who opted in and whose organization can read it (ADR-041). The API
 * chose the recipient and queued one event per person, in the transaction that raised the alert; the
 * inbox receipt, committed with this handler, makes a redelivered event send nothing. The link is not
 * a credential (it opens the alert behind sign-in), so it is kept on the stored event.
 */
function alertEmailConsumer(mailer: Mailer): EventConsumer {
  return {
    name: `email:${ALERT_EMAIL_EVENT_TYPE}`,
    eventType: ALERT_EMAIL_EVENT_TYPE,
    async handle(event) {
      await mailer.send(buildAlertEmail(AlertEmailRequestedPayloadSchema.parse(event.payload)));
    },
  };
}
