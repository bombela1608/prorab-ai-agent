// Invoices and recorded payments: MVP-B8.
import { linkFinance } from "@/modules/crm";
import { addHistorySubject } from "@/platform/transitions/history";
import { invoicesInRange, oldestLocationId, paymentsInRange } from "./queries";
export { financeResolvers } from "./graphql";
export { registerFinanceHandlers } from "./sending";
export { billingOfOrders, linkInvoiceOrders } from "./queries";
export { dueByDay, invoicesInRange, oldestLocationId, paymentsInRange, paymentsWhere, readTopUnpaid, sumOfInvoiceBalances, sumOfPayments, TOP_UNPAID_MAX } from "./queries";
export { COUNTING_PAYMENT_STATUSES, UNPAID_STATUSES } from "./rules";

// The timeline of a customer shows the invoices and payments in the range of the reader.
linkFinance({ invoicesInRange, paymentsInRange, oldestLocationId });
// Invoices and payments show their status changes to those who may read them.
addHistorySubject("INVOICE", {
  permission: "invoice.read",
  reaches: async (tx, filter, id) => (await tx.invoice.count({ where: { AND: [{ id }, invoicesInRange(filter, await oldestLocationId(tx))] } })) > 0,
});
addHistorySubject("PAYMENT", {
  permission: "payment.read",
  reaches: async (tx, filter, id) => (await tx.payment.count({ where: { AND: [{ id }, paymentsInRange(filter, await oldestLocationId(tx))] } })) > 0,
});
