import { z } from "zod";
import type { Transaction } from "@/platform/db";
import { companyContact, CONTACT_SETTING, NO_CONTACT } from "./contact";

/** The keys of the reminder switches, as PILOT-B8 names them. */
export const REMINDER_SETTINGS = { visits: "reminders.visits", invoices: "reminders.invoices" } as const;

/**
 * Receipts are emailed to customers (PILOT-B5). Off until the owner agrees, and only while messages to customers are on
 * (CUSTOMER_MESSAGES_SETTING): receiptsEmailed in src/modules/finance/sending.ts checks both.
 */
export const RECEIPT_EMAIL_SETTING = "receipts.send";

/**
 * The switch of every message of the system to customers by SMS or email (PILOT-B8): confirmations, changes and
 * reminders. Off until the owner agrees that customers get them; the reminder switches count only when it is on.
 */
export const CUSTOMER_MESSAGES_SETTING = "messages.send";

/**
 * The permission that switches on messages to customers: only an owner decides that the customers of the company get
 * them (PILOT-B8), not every member with tenant.manage.
 */
export const OWNER_SETTING_PERMISSION = "tenant.close";

/** A setting: the type of its value, its default, and the permission needed to change it besides tenant.manage. */
interface Setting {
  value: z.ZodType;
  default: unknown;
  permission?: string;
}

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
  /** Messages to customers are sent at all (PILOT-B8). Off by default until the owner agrees; only an owner changes it. */
  [CUSTOMER_MESSAGES_SETTING]: { value: z.boolean(), default: false, permission: OWNER_SETTING_PERMISSION },
  /**
   * Receipts of received payments are emailed to the customer (PILOT-B5). Off by default: no email goes to the customers
   * of a company until it is switched on. Receipts and their PDF are made either way. Only the owner switches it.
   */
  [RECEIPT_EMAIL_SETTING]: { value: z.boolean(), default: false, permission: OWNER_SETTING_PERMISSION },
} as const satisfies Record<string, Setting>;

/** The permission needed to change a setting besides tenant.manage, or null. */
export function settingPermission(key: SettingKey): string | null {
  const setting: Setting = SETTINGS[key];
  return setting.permission ?? null;
}

export type SettingKey = keyof typeof SETTINGS;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

/** The value of a switch of the company of the transaction: the stored one, or its default. Cost: one read by key. */
export async function switchOn(
  tx: Transaction,
  key: typeof REMINDER_SETTINGS.visits | typeof REMINDER_SETTINGS.invoices | typeof CUSTOMER_MESSAGES_SETTING | typeof RECEIPT_EMAIL_SETTING,
): Promise<boolean> {
  const row = await tx.tenantSetting.findFirst({ where: { key }, select: { value: true } });
  return row ? row.value === true : SETTINGS[key].default;
}
