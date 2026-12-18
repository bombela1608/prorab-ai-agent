// Invoices and recorded payments: MVP-B8.
import { addHistorySubject } from "@/platform/transitions/history";
import { invoicesInRange, oldestLocationId, paymentsInRange } from "./queries";
export { financeResolvers } from "./graphql";
export { registerFinanceHandlers } from "./sending";
export { billingOfOrders, linkInvoiceOrders } from "./queries";
export { invoicesInRange, oldestLocationId } from "./queries";

// Invoices and payments show their status changes to those who may read them.
addHistorySubject("INVOICE", {
  permission: "invoice.read",
  reaches: async (tx, filter, id) => (await tx.invoice.count({ where: { AND: [{ id }, invoicesInRange(filter, await oldestLocationId(tx))] } })) > 0,
});
addHistorySubject("PAYMENT", {
  permission: "payment.read",
  reaches: async (tx, filter, id) => (await tx.payment.count({ where: { AND: [{ id }, paymentsInRange(filter, await oldestLocationId(tx))] } })) > 0,
});
