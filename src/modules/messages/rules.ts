// Rules of the messages of the system to customers (PILOT-B8). See "Behaviour" and "Decided" in
// docs/milestones/pilot/backend.md#pilot-b8-sms-and-email.

/** The messages of part 1, as in the table of PILOT-B8. `chat-reply` follows with the answers by SMS and email. */
export const TEMPLATES = {
  visitConfirmed: "visit-confirmed",
  visitChanged: "visit-changed",
  visitCancelled: "visit-cancelled",
  visitReminder: "visit-reminder",
  invoiceReminder: "invoice-reminder",
} as const;
export type Template = (typeof TEMPLATES)[keyof typeof TEMPLATES];

/** The purposes of consent that the messages use. */
export const PURPOSES = { service: "service", reminder: "reminder" } as const;
export type Purpose = (typeof PURPOSES)[keyof typeof PURPOSES];

/** The purpose of each message: it decides which consent counts. */
export const PURPOSE_OF: Record<Template, Purpose> = {
  "visit-confirmed": PURPOSES.service,
  "visit-changed": PURPOSES.service,
  "visit-cancelled": PURPOSES.service,
  "visit-reminder": PURPOSES.reminder,
  "invoice-reminder": PURPOSES.reminder,
};

/** Every purpose and channel that a consent row may name, as the checks of the table `consent`. */
export const CONSENT_PURPOSES = ["service", "reminder", "marketing", "recording", "location"] as const;
export const CONSENT_CHANNELS = ["email", "sms", "phone", "whatsapp", "facebook", "push"] as const;

export const EMAIL = "email";
export const SMS = "sms";

/** `recipient_type` of a message to a customer in the table `notification`. */
export const TO_CUSTOMER = "customer";

/** Hours before a visit at which its reminders go (decided). */
export const VISIT_REMINDER_HOURS = [24, 2] as const;
/** Days from the due date of an invoice at which its reminders go: 3 before, on it, and 3, 7 and 14 after (decided). */
export const INVOICE_REMINDER_DAYS = [-3, 0, 3, 7, 14] as const;
/**
 * Local time of a reminder of an invoice on its day. The due date has no time, so the reminder goes in the morning, after
 * the quiet hours, when the office is open to answer.
 */
export const INVOICE_REMINDER_TIME = "09:00";

/** Quiet hours in the customer's zone (decided): nothing goes by itself from 21:00 to 08:00. */
export const QUIET_FROM = "21:00";
export const QUIET_UNTIL = "08:00";
/** A reminder that the quiet hours push closer than this to its visit is dropped (decided). */
export const REMINDER_LEAD_MINUTES = 30;

/** The errors of a message that could not go, as `CustomerMessage.error` names them. */
export const MESSAGE_ERRORS = { noChannel: "no_channel", providerError: "provider_error" } as const;

/**
 * How long a worker holds the messages it claimed, through sending_at. One claim takes MESSAGE_BATCH messages, each
 * about 15 s on a slow service at most. A message held longer was cut off: the next worker asks the service first.
 */
export const MESSAGE_LEASE_MS = 5 * 60_000;
/** Messages of one company sent in one round, so one busy company does not hold back the others. */
export const MESSAGE_BATCH = 20;

/** Most messages that `customerMessages` lists, as its description in the schema says. */
export const CUSTOMER_MESSAGES_MAX = 50;

/** The end of an unsubscribe link (decided): none, because a customer must always be able to stop messages. */
export { UNSUBSCRIBE_LINK_END } from "@/platform/links";
/** Evidence of a consent withdrawn by the link or the button of a mail program. */
export const UNSUBSCRIBE_EVIDENCE = "unsubscribe link";
/** Longest evidence that a member writes for a consent. */
export const EVIDENCE_MAX = 500;
