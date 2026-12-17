import { customersInRange, leadsInRange } from "@/modules/crm";
import { invoicesInRange, oldestLocationId } from "@/modules/finance";
import { ordersInRange } from "@/modules/orders";
import { visitsInRange } from "@/modules/schedule";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { scopeFilter } from "@/platform/permissions";

// The records that files can be attached to in the MVP, with the permission whose range decides who reaches them.
// Photos from a visit go on its order; the invoice page shows the files of its order.

export const ATTACHMENT_SUBJECTS = {
  CUSTOMER: "customer.read",
  LEAD: "lead.read",
  SALES_ORDER: "order.read",
  APPOINTMENT: "schedule.read",
  INVOICE: "invoice.read",
} as const;
export type AttachmentSubject = keyof typeof ATTACHMENT_SUBJECTS;
export const isAttachmentSubject = (type: string): type is AttachmentSubject => type in ATTACHMENT_SUBJECTS;

/**
 * The label of a record that the person reaches, or null if it is unknown, outside their range, or the person lacks
 * the permission to read it. Cost: one read.
 */
export async function subjectLabel(tx: Transaction, context: RequestContext, type: AttachmentSubject, id: string): Promise<string | null> {
  const permission = ATTACHMENT_SUBJECTS[type];
  if (!context.can(permission)) return null;
  const filter = scopeFilter(context, permission);
  switch (type) {
    case "CUSTOMER":
      return (await tx.customer.findFirst({ where: { AND: [{ id }, customersInRange(filter)] }, select: { displayName: true } }))?.displayName ?? null;
    case "LEAD": {
      const lead = await tx.lead.findFirst({ where: { AND: [{ id }, leadsInRange(filter)] }, select: { contactName: true, contactPhone: true, contactEmail: true } });
      return lead && (lead.contactName ?? lead.contactPhone ?? lead.contactEmail ?? "");
    }
    case "SALES_ORDER":
      return (await tx.salesOrder.findFirst({ where: { AND: [{ id }, ordersInRange(filter)] }, select: { number: true } }))?.number ?? null;
    case "APPOINTMENT": {
      const visit = await tx.appointment.findFirst({ where: { AND: [{ id }, visitsInRange(filter)] }, select: { order: { select: { number: true } } } });
      return visit && (visit.order?.number ?? "");
    }
    case "INVOICE": {
      const invoice = await tx.invoice.findFirst({ where: { AND: [{ id }, invoicesInRange(filter, await oldestLocationId(tx))] }, select: { number: true } });
      return invoice && (invoice.number ?? "");
    }
  }
}
