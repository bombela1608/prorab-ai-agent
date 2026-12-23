import { z } from "zod";
import { companyContact, CONTACT_SETTING, NO_CONTACT } from "./contact";

/** The keys of the reminder switches, as PILOT-B8 names them. */
export const REMINDER_SETTINGS = { visits: "reminders.visits", invoices: "reminders.invoices" } as const;

/** The key of the rule for late cancelling (PILOT-B6). */
export const CANCELLATION_SETTING = "orders.cancellation";
/** Longest time before a visit that can count as late: 30 days. A longer one would make every cancellation late. */
const FREE_HOURS_MAX = 720;

/**
 * The rule for late cancelling. Less than `freeHours` before the visit is late; then `late` decides: `free` cancels,
 * `fee` cancels and drafts an invoice of `fee`, in cents of the company's currency, and `ask` leaves the order for the
 * office to decide. With `taxed` the fee line gets the tax rate of the company, else none: whether a cancellation fee
 * is taxed differs by state, so each company chooses (decided 2026-12-22). The start value is 24 hours, `ask`, untaxed.
 */
export const cancellationRule = z.object({
  freeHours: z.number().int().min(0).max(FREE_HOURS_MAX),
  late: z.enum(["free", "fee", "ask"]),
  fee: z.number().int().min(0),
  taxed: z.boolean().default(false),
}).refine((rule) => rule.late !== "fee" || rule.fee > 0, { message: "The rule fee needs a fee above zero.", path: ["fee"] });
export type CancellationRule = z.infer<typeof cancellationRule>;
export const DEFAULT_CANCELLATION: CancellationRule = { freeHours: 24, late: "ask", fee: 0, taxed: false };

/**
 * Settings that a company can change in the MVP, with the type of each value and its default.
 * Another key is refused with VALIDATION.
 */
export const SETTINGS = {
  /** The owner closed the start checklist. */
  "onboarding.closed": { value: z.boolean(), default: false },
  /** The phone and email of the company for its customers (#243); empty texts when not given. */
  [CONTACT_SETTING]: { value: companyContact, default: NO_CONTACT },
  /** Reminders of visits to customers are sent (PILOT-B8); the owner can switch them off in Settings → Channels. */
  [REMINDER_SETTINGS.visits]: { value: z.boolean(), default: true },
  /** Reminders of invoices to customers are sent (PILOT-B8); separately from those of visits. */
  [REMINDER_SETTINGS.invoices]: { value: z.boolean(), default: true },
  /** The rule for late cancelling of orders (PILOT-B6). */
  [CANCELLATION_SETTING]: { value: cancellationRule, default: DEFAULT_CANCELLATION },
} as const;

export type SettingKey = keyof typeof SETTINGS;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}
