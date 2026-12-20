import { newId } from "@/platform/ids";
import { EmailNotSentError, oneLine, type Email, type EmailSender } from "./index";

export interface FakeEmailSender extends EmailSender {
  /** Emails sent so far, oldest first. */
  readonly sent: (Email & { messageId: string })[];
  /** Makes the next sends fail, as when the service cannot be reached. */
  failNext(count?: number): void;
}

/** Email sender in memory, for tests. */
export function createFakeEmailSender(): FakeEmailSender {
  const sent: (Email & { messageId: string })[] = [];
  let failures = 0;
  return {
    sent,
    failNext(count = 1) {
      failures = count;
    },
    async close() {},
    async send(email) {
      if (failures > 0) {
        failures -= 1;
        throw new EmailNotSentError();
      }
      const messageId = `<${newId()}@fake.invalid>`;
      // As the SMTP adapter: the subject and the sender name on one line.
      sent.push({ ...email, subject: oneLine(email.subject), ...(email.fromName === undefined ? {} : { fromName: oneLine(email.fromName) }), messageId });
      return { messageId };
    },
  };
}
