import { ATTENTION_MAX, enteredState, ON_HOLD_DAYS, type AttentionPart } from "@/modules/reports/parts";
import { scopeFilter } from "@/platform/permissions";
import { ordersInRange } from "./queries";

// The part of orders in "Needs attention" (PILOT-F7): orders on hold for more than ON_HOLD_DAYS days, since they were
// put on hold.

const DAY_MS = 86_400_000;

export const ordersOnHold: AttentionPart = async (tx, context, filter) => {
  if (!context.can("order.read")) return [];
  const rows = await tx.salesOrder.findMany({
    where: { AND: [ordersInRange(scopeFilter(context, "order.read")), { status: "on_hold" }, filter.locationId ? { locationId: filter.locationId } : {}] },
    select: { id: true, number: true, updatedAt: true },
  });
  const held = await enteredState(tx, "sales_order", rows.map((row) => row.id), "on_hold");
  const limit = context.now.getTime() - ON_HOLD_DAYS * DAY_MS;
  return rows
    .map((row) => ({ reason: "ORDER_ON_HOLD" as const, subject: { type: "SALES_ORDER", id: row.id, label: row.number }, since: held.get(row.id) ?? row.updatedAt }))
    .filter((entry) => entry.since.getTime() < limit)
    .sort((a, b) => a.since.getTime() - b.since.getTime())
    .slice(0, ATTENTION_MAX);
};
