// Orders and their lines: MVP-B6.
export { orderResolvers } from "./graphql";
export { UNCONFIRMED_ORDER_HOURS } from "./commands";
export { REQUEST_EXPIRED } from "./rules";
export { ordersInRange, readOrders } from "./queries";

import { linkOrders } from "@/modules/crm";
import { linkInvoiceOrders } from "@/modules/finance";
import { linkVisitOrders } from "@/modules/schedule";
import { addHistorySubject } from "@/platform/transitions/history";
import { ordersByIds, ordersInRange, ordersWinning } from "./queries";

// Customers and leads show their orders: the order that won a lead, and orders on the timeline of a customer.
linkOrders({ ordersInRange, wonBy: ordersWinning });
// Visits show their order, and take only orders in the range of the person.
linkVisitOrders(ordersByIds, ordersInRange);
// Invoices and payments show their order; own ones are those of own orders.
linkInvoiceOrders(ordersInRange, ordersByIds);
// Orders show their status changes to those who may read the order, and those of their visits, such as a move in the
// calendar or "On my way" (#254).
addHistorySubject("SALES_ORDER", {
  permission: "order.read",
  reaches: async (tx, filter, id) => (await tx.salesOrder.count({ where: { AND: [{ id }, ordersInRange(filter)] } })) > 0,
  related: async (tx, id) => [{ type: "APPOINTMENT", ids: (await tx.appointment.findMany({ where: { orderId: id }, select: { id: true } })).map((visit) => visit.id) }],
});
