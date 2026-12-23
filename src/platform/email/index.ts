import { config } from "@/platform/config";
import { isDemoCompany } from "@/platform/demo";
import { createFakeEmailSender } from "./fake";
import { createSmtpEmailSender } from "./smtp";

/**
 * One email, ready to send. Its texts come from the message files; the caller fills them in.
 * Reporting returned emails follows with EmailReceiver in the pilot.
 */
export interface Email {
  to: string;
  /** Put on one line by the adapter (oneLine). */
  subject: string;
  /** The name shown as the sender, such as the name of the company, before the address of EMAIL_FROM; on one line too. */
  fromName?: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** Files sent with the email, such as the PDF of an invoice. */
  attachments?: EmailAttachment[];
  /**
   * The Message-ID header, `<random@host>`, when the caller sends the same email again after a cut-off send (PILOT-B8):
   * mail programs then show it once. Without it the service makes one.
   */
  messageId?: string;
  /**
   * The address that ends these emails, for the headers List-Unsubscribe and List-Unsubscribe-Post (one click, RFC 8058),
   * which the button of mail programs uses (PILOT-B8).
   */
  unsubscribeUrl?: string;
}

/** The value of List-Unsubscribe-Post: the mail program posts it to the address of List-Unsubscribe (RFC 8058). */
export const ONE_CLICK_UNSUBSCRIBE = "List-Unsubscribe=One-Click";

/** The headers of an email that can be ended by one click, or none. */
export function unsubscribeHeaders(email: Email): Record<string, string> {
  return email.unsubscribeUrl ? { "List-Unsubscribe": `<${email.unsubscribeUrl}>`, "List-Unsubscribe-Post": ONE_CLICK_UNSUBSCRIBE } : {};
}

export interface EmailAttachment {
  fileName: string;
  contentType: string;
  content: Uint8Array;
}

export interface EmailSender {
  /** Sends one email. Returns the id that the email service gave it. */
  send(email: Email): Promise<{ messageId: string }>;
  /** Ends the connections that the sender keeps open between emails. The worker calls it when it stops. */
  close(): Promise<void>;
}

/**
 * Thrown when the email service refuses the email or cannot be reached. The cause is the error of the service. The
 * message never names the address, because it goes to logs, error reports and `last_error`.
 */
export class EmailNotSentError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The email was not sent.", options);
    this.name = "EmailNotSentError";
  }
}

/**
 * Text for an email header or a single line of a PDF: line breaks and other control characters become a space, so text
 * of a company cannot add a header such as Bcc (#418). Runs of space become one.
 */
export const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/ {2,}/g, " ").trim();

let current: EmailSender | undefined;

/** Returns the email sender that EMAIL_ADAPTER selects. */
export function emailSender(): EmailSender {
  if (!current) {
    const settings = config();
    current =
      settings.EMAIL_ADAPTER === "smtp"
        ? createSmtpEmailSender({
            host: settings.SMTP_HOST!,
            port: settings.SMTP_PORT!,
            secure: settings.SMTP_SECURE,
            user: settings.SMTP_USER,
            password: settings.SMTP_PASSWORD,
            from: settings.EMAIL_FROM,
          })
        : createFakeEmailSender();
  }
  return current;
}

let demo: EmailSender | undefined;

/**
 * The email sender for the emails of a company: the fake for a copy of the demo company, so no email of the demo leaves
 * the platform (PILOT-B11), else the sender of EMAIL_ADAPTER. Cost: isDemoCompany.
 */
export async function emailSenderFor(tenantId: string): Promise<EmailSender> {
  if (!(await isDemoCompany(tenantId))) return emailSender();
  demo ??= createFakeEmailSender({ keep: false });
  return demo;
}
