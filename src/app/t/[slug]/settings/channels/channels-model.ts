import { REMINDER_SETTINGS } from "@/modules/company/settings";
import { hasMessage, t } from "@/ui/messages";

// The page of channels (PILOT-F7, Messages): the company's number and mailbox, and the reminder switches.

export type ReminderKind = keyof typeof REMINDER_SETTINGS;
export const REMINDER_KINDS = Object.keys(REMINDER_SETTINGS) as ReminderKind[];

type Registration = "NONE" | "PENDING" | "APPROVED" | "REJECTED";
type ExampleKey = "name" | "visitDay" | "visitDayEs" | "time" | "number" | "amount" | "invoiceDay" | "invoiceDayEs" | "link";

interface Channel {
  kind: string;
  address?: string | null;
  registration: string;
  missing: readonly string[];
  active: boolean;
}

/** Whether each kind of reminder is on. A setting that is not stored, or not true or false, counts as on, as its default. */
export function remindersOf(settings: readonly { key: string; value: unknown }[]): Record<ReminderKind, boolean> {
  const valueOf = (key: string) => settings.find((setting) => setting.key === key)?.value;
  return Object.fromEntries(REMINDER_KINDS.map((kind) => [kind, valueOf(REMINDER_SETTINGS[kind]) !== false])) as Record<ReminderKind, boolean>;
}

export interface Senders {
  sms: { address: string; status: string; missing: string | null } | null;
  email: { address: string } | null;
  /** Until the number is registered, messages go by email. */
  byEmail: boolean;
}

/** The active SMS number and mailbox of the company, with where the registration with the carriers stands. */
export function sendersOf(channels: readonly Channel[]): Senders {
  const active = (kind: string) => channels.find((channel) => channel.kind === kind && channel.active) ?? null;
  const sms = active("SMS");
  const email = active("EMAIL");
  const missing = sms?.missing.map((item) => {
    const key = `channels.missingItem.${item}`;
    return hasMessage(key) ? t(key) : item;
  }) ?? [];
  return {
    sms: sms ? { address: sms.address ?? "", status: t(`channels.registration.${sms.registration as Registration}`), missing: missing.length > 0 ? t("channels.missing", { items: missing.join(", ") }) : null } : null,
    email: email?.address ? { address: email.address } : null,
    byEmail: sms?.registration !== "APPROVED",
  };
}

/** Each reminder as the customer reads it, with example data, in English and Spanish. */
export function examplesOf(kind: ReminderKind, company: string): { language: string; text: string }[] {
  const data = (key: ExampleKey) => t(`channels.exampleData.${key}`);
  const shared = { name: data("name"), company, time: data("time"), number: data("number"), amount: data("amount"), link: data("link") };
  const template = kind === "visits" ? "visit" : "invoice";
  const [day, dayEs] = kind === "visits" ? (["visitDay", "visitDayEs"] as const) : (["invoiceDay", "invoiceDayEs"] as const);
  return [
    { language: t("channels.english"), text: t(`channels.examples.${template}.en`, { ...shared, day: data(day) }) },
    { language: t("channels.spanish"), text: t(`channels.examples.${template}.es`, { ...shared, day: data(dayEs) }) },
  ];
}
