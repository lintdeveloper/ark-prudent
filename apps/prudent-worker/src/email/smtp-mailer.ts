import { createTransport } from 'nodemailer';
import type { Mailer } from './email-consumers';

/** SMTP via nodemailer. Mailpit locally; a transactional provider's SMTP endpoint when deployed. */
export function smtpMailer(smtpUrl: string, from: string): Mailer & { close(): void } {
  const transport = createTransport(smtpUrl);
  return {
    async send(m) {
      await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text, html: m.html });
    },
    close: () => transport.close(),
  };
}
