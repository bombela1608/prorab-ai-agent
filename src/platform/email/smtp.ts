import nodemailer from "nodemailer";
import { EmailNotSentError, type EmailSender } from "./index";

export interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  /**
   * Lets a connection without TLS send. By default only to a service on this machine, such as Mailpit, which offers no
   * STARTTLS.
   */
  plainTextAllowed?: boolean;
  from: string;
}

/** Hosts of this machine: plain text sent to them never crosses a network. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export const isLoopbackHost = (host: string) => LOOPBACK_HOSTS.has(host.toLowerCase());

/** Sends email over SMTP: Amazon SES online, Mailpit locally. */
export function createSmtpEmailSender(settings: SmtpSettings): EmailSender {
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    // Without TLS from the start, STARTTLS is required: nodemailer would otherwise send the sign-in and the email in
    // plain text to a service that does not offer it (#148, owner decided 2026-12-19).
    requireTLS: !settings.secure && !(settings.plainTextAllowed ?? isLoopbackHost(settings.host)),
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
