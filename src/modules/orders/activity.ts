import type { ActivityKind } from "@/modules/reports/parts";
import { scopeFilter } from "@/platform/permissions";
import { ordersInRange } from "./queries";

// The part of orders in the recent activity of the dashboard (PILOT-F7.D10), as the orders list reads them.

export const orderActivity: ActivityKind = {
  entityType: "sales_order",
  permission: "order.read",
  async labels(tx, context, filter, ids) {
    const rows = await tx.salesOrder.findMany({
      where: { AND: [{ id: { in: [...ids] } }, ordersInRange(scopeFilter(context, "order.read")), filter.locationId ? { locationId: filter.locationId } : {}] },
      select: { id: true, number: true },
    });
    return new Map(rows.map((row) => [row.id, row.number]));
  },
};
