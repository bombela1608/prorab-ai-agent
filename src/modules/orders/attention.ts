import { ATTENTION_MAX, enteredState, ON_HOLD_DAYS, type AttentionPart } from "@/modules/reports/parts";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { scopeFilter } from "@/platform/permissions";
import { ordersInRange } from "./queries";

// The part of orders in "Needs attention" (PILOT-F7): orders on hold for more than ON_HOLD_DAYS days, since they were
// put on hold. The block Orders (PILOT-F7.D24) marks the same orders as waiting.

const DAY_MS = 86_400_000;

/**
 * The orders on hold for more than ON_HOLD_DAYS days in the range of the person and, if given, one location, the longest
 * held first. Cost: one query of the orders on hold, one of their history.
 */
export async function ordersHeldLong(tx: Transaction, context: RequestContext, locationId: string | null) {
  const rows = await tx.salesOrder.findMany({
    where: { AND: [ordersInRange(scopeFilter(context, "order.read")), { status: "on_hold" }, locationId ? { locationId } : {}] },
    select: { id: true, number: true, updatedAt: true },
  });
  const held = await enteredState(tx, "sales_order", rows.map((row) => row.id), "on_hold");
  const limit = context.now.getTime() - ON_HOLD_DAYS * DAY_MS;
  return rows
    .map((row) => ({ id: row.id, number: row.number, since: held.get(row.id) ?? row.updatedAt }))
    .filter((row) => row.since.getTime() < limit)
    .sort((a, b) => a.since.getTime() - b.since.getTime());
}

export const ordersOnHold: AttentionPart = async (tx, context, filter) => {
  if (!context.can("order.read")) return [];
  return (await ordersHeldLong(tx, context, filter.locationId))
    .slice(0, ATTENTION_MAX)
    .map((row) => ({ reason: "ORDER_ON_HOLD" as const, subject: { type: "SALES_ORDER", id: row.id, label: row.number }, since: row.since }));
};
