import { customersInRange, leadsInRange } from "@/modules/crm";
import { invoicesInRange, oldestLocationId } from "@/modules/finance";
import { ordersInRange } from "@/modules/orders/queries";
import { visitsInRange } from "@/modules/schedule";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { scopeFilter } from "@/platform/permissions";

// The records that files can be attached to in the MVP, with the permissions whose range decides who reaches them:
// `read` to see the files, `manage` to add or take off one. See "Subjects" in docs/api/README.md#graphql-conventions.
// Photos from a visit go on its order; the invoice page shows the files of its order.

export const ATTACHMENT_SUBJECTS = {
  CUSTOMER: { read: "customer.read", manage: "customer.manage" },
  LEAD: { read: "lead.read", manage: "lead.manage" },
  SALES_ORDER: { read: "order.read", manage: "order.manage" },
  APPOINTMENT: { read: "schedule.read", manage: "schedule.manage" },
  INVOICE: { read: "invoice.read", manage: "invoice.manage" },
} as const;
export type AttachmentSubject = keyof typeof ATTACHMENT_SUBJECTS;
export const isAttachmentSubject = (type: string): type is AttachmentSubject => type in ATTACHMENT_SUBJECTS;

/**
 * The label of a record that the person reaches, or null if it is unknown, outside their range, or the person lacks
 * the permission of the record for this use. Cost: one read.
 */
export async function subjectLabel(tx: Transaction, context: RequestContext, type: AttachmentSubject, id: string, use: "read" | "manage" = "read"): Promise<string | null> {
  const permission = ATTACHMENT_SUBJECTS[type][use];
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
