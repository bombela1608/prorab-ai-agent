import { newId } from "@/platform/ids";
import { EmailNotSentError, type Email, type EmailSender } from "./index";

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
      sent.push({ ...email, messageId });
      return { messageId };
    },
  };
}
