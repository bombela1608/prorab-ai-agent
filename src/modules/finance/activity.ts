import type { ActivityKind } from "@/modules/reports/parts";
import { formatMoney } from "@/ui/format";
import { invoicesWhere, paymentsWhere } from "./queries";

// The parts of finance in the recent activity of the dashboard (PILOT-F7.D10), with the filters of their lists. A
// payment is named by its amount, as on the timeline of a customer.

export const invoiceActivity: ActivityKind = {
  entityType: "invoice",
  permission: "invoice.read",
  async labels(tx, context, filter, ids) {
    const rows = await tx.invoice.findMany({
      where: { AND: [{ id: { in: [...ids] } }, await invoicesWhere(tx, context, { locationId: filter.locationId }, filter.known)] },
      select: { id: true, number: true },
    });
    return new Map(rows.map((row) => [row.id, row.number ?? row.id]));
  },
};

export const paymentActivity: ActivityKind = {
  entityType: "payment",
  permission: "payment.read",
  async labels(tx, context, filter, ids) {
    const rows = await tx.payment.findMany({
      where: { AND: [{ id: { in: [...ids] } }, await paymentsWhere(tx, context, { locationId: filter.locationId }, filter.known)] },
      select: { id: true, amount: true, currency: true },
    });
    return new Map(rows.map((row) => [row.id, formatMoney(row.amount, row.currency)]));
  },
};
