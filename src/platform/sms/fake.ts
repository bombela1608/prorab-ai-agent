import { newId } from "@/platform/ids";
import { SMS_MAX_LENGTH, SmsNotSentError, type Sms, type SmsSender } from "./index";

export interface FakeSmsSender extends SmsSender {
  /** SMS sent so far, oldest first. */
  readonly sent: (Sms & { providerRef: string })[];
  /** Makes the next sends fail, as when the service cannot be reached. */
  failNext(count?: number): void;
}

/**
 * SMS sender in memory, for tests and locally. With `keep: false` it keeps no SMS, as the sender of the demo company,
 * which runs for months in the worker. It refuses a text longer than SMS_MAX_LENGTH, as Twilio refuses a long one.
 */
export function createFakeSmsSender(options: { keep?: boolean } = {}): FakeSmsSender {
  const keep = options.keep ?? true;
  const sent: (Sms & { providerRef: string })[] = [];
  const byRef = new Map<string, string>();
  let failures = 0;
  return {
    sent,
    failNext(count = 1) {
      failures = count;
    },
    async send(sms) {
      if (failures > 0) {
        failures -= 1;
        throw new SmsNotSentError();
      }
      if (sms.body.length > SMS_MAX_LENGTH) throw new SmsNotSentError({ cause: new Error(`The text has more than ${SMS_MAX_LENGTH} characters.`) });
      const providerRef = `SM${newId().replaceAll("-", "")}`;
      if (keep) {
        sent.push({ ...sms, providerRef });
        byRef.set(sms.ref, providerRef);
      }
      return { providerRef };
    },
    async find(ref) {
      const providerRef = byRef.get(ref);
      return providerRef ? { providerRef } : null;
    },
  };
}
