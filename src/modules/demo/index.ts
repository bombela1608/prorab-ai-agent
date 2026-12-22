// The public demo (PILOT-B11): the invented company "Bright Home Services" and how a copy of it is built.
import type { Transaction } from "@/platform/db";
import { DEMO_NUMBERS } from "./build";

export { buildDemoCompany, DEMO_COMPANY, DEMO_NUMBERS, type BuildOptions } from "./build";
export { claimNightlyRenewal, DEMO_OLD_PREFIX, DEMO_SLUG, renewDemoCompany, renewDemoCompanyIfDue, runningRenewal, type RenewResult } from "./copies";
export { DEMO_LOGINS } from "./data";
export { purgeOldDemoCopies, type DemoPurgeReport } from "./purge";

const numberOf = (series: keyof typeof DEMO_NUMBERS) => `${DEMO_NUMBERS[series].prefix}${DEMO_NUMBERS[series].value}`;

/**
 * The records that the tour opens (PILOT-F11). Each copy has its own ids, so the tour finds them by these fixed values
 * with demoRecordIds.
 */
export const DEMO_RECORDS = {
  order: { number: numberOf("sales_order"), customer: "Maria Perez" },
  quote: { number: numberOf("quote"), customer: "Hill Cafe" },
  invoice: { number: numberOf("invoice"), customer: "Maria Perez" },
  /** The conversation of Maria Perez about her visit. */
  conversation: { customer: "Maria Perez" },
} as const;

/** The ids of DEMO_RECORDS in one copy. Runs in the transaction of the copy. Cost: four reads by index. */
export async function demoRecordIds(tx: Transaction): Promise<{ order: string; quote: string; invoice: string; conversation: string }> {
  const [order, quote, invoice, conversation] = await Promise.all([
    tx.salesOrder.findFirstOrThrow({ where: { number: DEMO_RECORDS.order.number }, select: { id: true } }),
    tx.quote.findFirstOrThrow({ where: { number: DEMO_RECORDS.quote.number }, orderBy: { revision: "desc" }, select: { id: true } }),
    tx.invoice.findFirstOrThrow({ where: { number: DEMO_RECORDS.invoice.number }, select: { id: true } }),
    tx.conversation.findFirstOrThrow({ where: { customer: { displayName: DEMO_RECORDS.conversation.customer } }, select: { id: true } }),
  ]);
  return { order: order.id, quote: quote.id, invoice: invoice.id, conversation: conversation.id };
}

/**
 * Statuses of the pilot workflows that the demo company leaves out, because their stories are not on main. Each of
 * those stories adds its records to the script and takes its names off this list (PILOT-B11 Done when 1).
 */
export const DEMO_LEFT_OUT: Readonly<Record<string, { statuses: readonly string[]; story: string }>> = {
  "conversation:ai": { statuses: ["ai_active", "waiting_customer"], story: "PILOT-B3" },
  "sales_order:hold": { statuses: ["on_hold"], story: "PILOT-B6" },
  "payment:cards": { statuses: ["cancelled", "partially_refunded", "refunded", "disputed", "charged_back"], story: "PILOT-B5" },
  "invoice:write_off": { statuses: ["uncollectible"], story: "PILOT-B5" },
  "integration_connection:stripe": { statuses: ["authorizing", "connected", "needs_reauth", "disconnected"], story: "PILOT-B5" },
};
