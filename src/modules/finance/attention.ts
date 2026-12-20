import { ATTENTION_MAX, enteredState, type AttentionPart } from "@/modules/reports/parts";
import { invoicesWhere, paymentsWhere } from "./queries";

// The parts of finance in "Needs attention" (PILOT-F7): overdue invoices, as the Overdue view lists them, since their
// due date; and disputed payments, since the dispute began.

export const overdueInvoices: AttentionPart = async (tx, context, filter) => {
  if (!context.can("invoice.read")) return [];
  const rows = await tx.invoice.findMany({
    where: await invoicesWhere(tx, context, { overdue: true, locationId: filter.locationId }, filter.known),
    select: { id: true, number: true, dueAt: true },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    take: ATTENTION_MAX,
  });
  return rows.map((row) => ({ reason: "INVOICE_OVERDUE", subject: { type: "INVOICE", id: row.id, label: row.number ?? row.id }, since: row.dueAt! }));
};

export const disputedPayments: AttentionPart = async (tx, context, filter) => {
  if (!context.can("payment.read")) return [];
  const rows = await tx.payment.findMany({
    where: await paymentsWhere(tx, context, { status: ["DISPUTED"], locationId: filter.locationId }, filter.known),
    select: { id: true, updatedAt: true, customer: { select: { displayName: true } } },
  });
  const disputed = await enteredState(tx, "payment", rows.map((row) => row.id), "disputed");
  return rows
    .map((row) => ({ reason: "PAYMENT_DISPUTED" as const, subject: { type: "PAYMENT", id: row.id, label: row.customer.displayName }, since: disputed.get(row.id) ?? row.updatedAt }))
    .sort((a, b) => a.since.getTime() - b.since.getTime())
    .slice(0, ATTENTION_MAX);
};
