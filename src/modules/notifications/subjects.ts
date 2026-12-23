import { customersInRange, leadsInRange } from "@/modules/crm";
import { invoicesInRange, oldestLocationId, paymentsInRange } from "@/modules/finance";
import { ordersInRange } from "@/modules/orders";
import { quotesInRange } from "@/modules/quotes";
import { visitsInRange } from "@/modules/schedule";
import { tasksInRange } from "@/modules/tasks/queries";
import type { Transaction } from "@/platform/db";
import type { ScopeFilter } from "@/platform/permissions";

// Which records of a notice a member may see. Each table uses the range rule of its own module, so a notice follows the
// same range as the lists: it is checked when the notice is made and again when it is read.

type Visible = (tx: Transaction, filter: ScopeFilter, ids: string[]) => Promise<{ id: string }[]>;

const select = { id: true } as const;

/** The table that a knowledge_failed notice names: the document, which keeps its name over its versions. */
export const KNOWLEDGE_SUBJECT = "knowledge_document";

/** The tables a notice can name. A story that tells about a record of another table adds it here. */
export const SUBJECTS: Readonly<Record<string, Visible>> = {
  customer: (tx, filter, ids) => tx.customer.findMany({ where: { AND: [{ id: { in: ids } }, customersInRange(filter)] }, select }),
  lead: (tx, filter, ids) => tx.lead.findMany({ where: { AND: [{ id: { in: ids } }, leadsInRange(filter)] }, select }),
  sales_order: (tx, filter, ids) => tx.salesOrder.findMany({ where: { AND: [{ id: { in: ids } }, ordersInRange(filter)] }, select }),
  appointment: (tx, filter, ids) => tx.appointment.findMany({ where: { AND: [{ id: { in: ids } }, visitsInRange(filter)] }, select }),
  invoice: async (tx, filter, ids) => tx.invoice.findMany({ where: { AND: [{ id: { in: ids } }, invoicesInRange(filter, await oldestLocationId(tx))] }, select }),
  payment: async (tx, filter, ids) => tx.payment.findMany({ where: { AND: [{ id: { in: ids } }, paymentsInRange(filter, await oldestLocationId(tx))] }, select }),
  // A conversation has no owner or location: whoever may read conversations sees each of them.
  conversation: (tx, _filter, ids) => tx.conversation.findMany({ where: { id: { in: ids } }, select }),
  // A knowledge document has no owner or location: whoever may read knowledge sees each document.
  [KNOWLEDGE_SUBJECT]: (tx, _filter, ids) => tx.knowledgeDocument.findMany({ where: { id: { in: ids } }, select }),
  task: (tx, filter, ids) => tx.task.findMany({ where: { AND: [{ id: { in: ids } }, tasksInRange(filter)] }, select }),
  quote: (tx, filter, ids) => tx.quote.findMany({ where: { AND: [{ id: { in: ids } }, quotesInRange(filter)] }, select }),
};

/** The ids of the records of one table that are in the range of the filter. A table that is not listed is a defect. */
export async function visibleIds(tx: Transaction, filter: ScopeFilter, type: string, ids: string[]): Promise<Set<string>> {
  const visible = SUBJECTS[type];
  if (!visible) throw new Error(`Notices cannot name records of ${type}.`);
  return new Set((await visible(tx, filter, ids)).map((row) => row.id));
}
