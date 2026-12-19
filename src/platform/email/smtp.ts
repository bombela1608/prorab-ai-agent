import nodemailer from "nodemailer";
import { EmailNotSentError, type EmailSender } from "./index";

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

/** Sends email over SMTP: Amazon SES online, Mailpit locally. */
export function createSmtpEmailSender(settings: SmtpSettings): EmailSender {
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    // Keeps connections open between emails, so each email needs no new connection and no new sign-in.
    pool: true,
    auth: settings.user && settings.password ? { user: settings.user, pass: settings.password } : undefined,
  });

  return {
    async close() {
      transport.close();
    },
    async send(email) {
      try {
        const info = await transport.sendMail({
          from: settings.from,
          to: email.to,
          replyTo: email.replyTo,
          subject: email.subject,
          text: email.text,
          html: email.html,
          attachments: email.attachments?.map((file) => ({ filename: file.fileName, contentType: file.contentType, content: Buffer.from(file.content) })),
        });
        return { messageId: info.messageId };
      } catch (error) {
        throw new EmailNotSentError({ cause: error });
      }
    },
  };
}
