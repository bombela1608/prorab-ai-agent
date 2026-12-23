import { customersInRange } from "@/modules/crm/queries";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { CUSTOMER_MESSAGES_MAX, MESSAGE_ERRORS, TO_CUSTOMER } from "./rules";

// customerMessages (PILOT-B8): the messages of the system about a record and their state, for the office.

/** The customer and the record ids of a subject, or null for a subject that has no messages or is unknown. */
async function subjectOf(tx: Transaction, type: string, id: string): Promise<{ customerId: string; where: object } | null> {
  if (type === "CUSTOMER") return { customerId: id, where: { recipientId: id } };
  if (type === "APPOINTMENT") {
    const visit = await tx.appointment.findUnique({ where: { id }, select: { order: { select: { customerId: true } } } });
    return visit?.order ? { customerId: visit.order.customerId, where: { subjectId: id } } : null;
  }
  if (type === "INVOICE") {
    const invoice = await tx.invoice.findUnique({ where: { id }, select: { customerId: true } });
    return invoice ? { customerId: invoice.customerId, where: { subjectId: id } } : null;
  }
  if (type === "SALES_ORDER") {
    const order = await tx.salesOrder.findUnique({ where: { id }, select: { customerId: true, appointments: { select: { id: true } }, invoices: { select: { id: true } } } });
    if (!order) return null;
    return { customerId: order.customerId, where: { subjectId: { in: [...order.appointments, ...order.invoices].map((record) => record.id) } } };
  }
  return null;
}

/** The state of a message as the schema names it. */
function stateOf(row: { sentAt: Date | null; failedAt: Date | null }) {
  if (row.sentAt) return "SENT";
  return row.failedAt ? "FAILED" : "WAITING";
}

/**
 * The messages to the customer about a visit, order, invoice or customer, newest first, at most CUSTOMER_MESSAGES_MAX.
 * Empty for a record outside the person's range of customers. Cost: one read of the record, one of the customer, one
 * of the messages.
 */
export async function readCustomerMessages(context: RequestContext, subject: { type: string; id: string }) {
  return withTenant(context.tenantId, async (tx) => {
    const found = await subjectOf(tx, subject.type, subject.id);
    if (!found) return [];
    const visible = await tx.customer.count({ where: { AND: [{ id: found.customerId }, customersInRange(scopeFilter(context, "customer.read"))] } });
    if (visible === 0) return [];
    const rows = await tx.notification.findMany({
      where: { recipientType: TO_CUSTOMER, recipientId: found.customerId, ...found.where },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: CUSTOMER_MESSAGES_MAX,
    });
    return rows.map((row) => ({
      id: row.id,
      template: row.template,
      // A message that found no way has no channel (the schema: null if the customer could not be reached).
      channel: row.failedAt && row.error === MESSAGE_ERRORS.noChannel ? null : row.channel.toUpperCase(),
      state: stateOf(row),
      error: row.failedAt ? row.error : null,
      createdAt: row.createdAt,
      sentAt: row.sentAt,
    }));
  });
}
