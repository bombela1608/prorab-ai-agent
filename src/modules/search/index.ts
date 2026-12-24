import { searchConversations } from "@/modules/conversations/search";
import { searchCustomers, searchLeads } from "@/modules/crm/search";
import { searchInvoices } from "@/modules/finance/search";
import { searchOrders } from "@/modules/orders/search";
import { searchQuotes } from "@/modules/quotes/search";
import type { RequestContext } from "@/platform/context";
import { withTenant } from "@/platform/tenancy";
import { SEARCH_MIN_CHARS, type Found, type SearchPart } from "./parts";

// `search` of PILOT-B10: customers, leads, quotes, orders, invoices and conversations by name, phone, email and number.
// Each module gives its own part.

export { SEARCH_MIN_CHARS };

/** The kinds in the order of the answer, after the records whose number was given exactly. */
const PARTS: readonly SearchPart[] = [searchCustomers, searchLeads, searchQuotes, searchOrders, searchInvoices, searchConversations];

/**
 * At most 5 records of each kind, only from the range of the person, so the answer never tells that a record outside
 * it exists. A number with a prefix, such as INV-104, is found exactly and comes first.
 * Cost: one transaction, two or three queries per kind the person may read. A name is not looked for in numbers, nor a
 * number in names; see numberPiece.
 */
export async function search(context: RequestContext, args: Record<string, unknown>) {
  const text = String(args.text ?? "").trim();
  if (text.length < SEARCH_MIN_CHARS) return [];
  const found = await withTenant(context.tenantId, async (tx) => {
    const all: Found[] = [];
    for (const part of PARTS) all.push(...(await part(tx, context, text)));
    return all;
  });
  return [...found.filter((entry) => entry.exact), ...found.filter((entry) => !entry.exact)].map((entry) => ({
    subject: { type: entry.type, id: entry.id, label: entry.label },
    detail: entry.detail,
  }));
}
