import { isDemoCompany } from "@/platform/demo";
import { createFakeSmsSender } from "./fake";

// SMS to customers (PILOT-B8). The adapter `twilio` follows with the account of the owner; until then the fake sends,
// and nothing leaves the platform. See "Interfaces" in docs/architecture.md.

/** One SMS, ready to send. The text comes from the message files and names the company. */
export interface Sms {
  /** The number of the customer, E.164. */
  to: string;
  /** The number of the company, E.164. */
  from: string;
  body: string;
  /**
   * Our id of the message. The service keeps it with the SMS, so after a send that was cut off, `find` tells whether
   * the SMS left (PILOT-B8, done when 1).
   */
  ref: string;
}

export interface SmsSender {
  /** Sends one SMS. Returns the id that the service gave it. */
  send(sms: Sms): Promise<{ providerRef: string }>;
  /** The id of the service of an SMS sent with this ref of ours, or null if none left. */
  find(ref: string): Promise<{ providerRef: string } | null>;
}

/**
 * Thrown when the service refuses the SMS or cannot be reached. The cause is the error of the service. The message never
 * names the number, because it goes to logs, error reports and `notification.error`.
 */
export class SmsNotSentError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The SMS was not sent.", options);
    this.name = "SmsNotSentError";
  }
}

/** Most characters of one SMS (decided): two parts of a long message. */
export const SMS_MAX_LENGTH = 320;

let current: SmsSender | undefined;

/** The SMS sender. Only the fake exists until the adapter `twilio` comes. */
export function smsSender(): SmsSender {
  current ??= createFakeSmsSender();
  return current;
}

let demo: SmsSender | undefined;

/**
 * The SMS sender for the messages of a company: the fake for a copy of the demo company, so no SMS of the demo leaves
 * the platform (PILOT-B11), else smsSender(). Cost: isDemoCompany.
 */
export async function smsSenderFor(tenantId: string): Promise<SmsSender> {
  if (!(await isDemoCompany(tenantId))) return smsSender();
  demo ??= createFakeSmsSender({ keep: false });
  return demo;
}
