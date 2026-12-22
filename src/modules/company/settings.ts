import { z } from "zod";
import { companyContact, CONTACT_SETTING, NO_CONTACT } from "./contact";

/** The keys of the reminder switches, as PILOT-B8 names them. */
export const REMINDER_SETTINGS = { visits: "reminders.visits", invoices: "reminders.invoices" } as const;

/** Receipts are emailed to customers (PILOT-B5). Off until the owner of the platform agrees: see below. */
export const RECEIPT_EMAIL_SETTING = "receipts.send";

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
  /**
   * Receipts of received payments are emailed to the customer (PILOT-B5). Off by default: no email goes to the customers
   * of a company until it is switched on. Receipts and their PDF are made either way. Only the owner switches it.
   */
  [RECEIPT_EMAIL_SETTING]: { value: z.boolean(), default: false, permission: "tenant.close" },
} satisfies Record<string, Setting>;

/**
 * A setting of the catalog. `permission` is needed besides tenant.manage of tenantSettingSet, for a setting that only
 * the owner may change: emailing receipts sends mail to every customer of the company, so only the owner switches it.
 */
export interface Setting {
  value: z.ZodType;
  default: unknown;
  permission?: string;
}

export type SettingKey = keyof typeof SETTINGS;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}
