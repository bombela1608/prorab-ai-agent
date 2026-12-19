import { customerSearch } from "@/modules/crm/queries";
import { scopeFilter } from "@/platform/permissions";
import { numberOf, numberPiece, SEARCH_PER_KIND, type SearchPart } from "@/modules/search/parts";
import { ordersInRange } from "./queries";

// The part of orders in the search (PILOT-B10): by number, or by the name, phone or email of the customer.

/**
 * The customers whose orders the search looks at. They are found first, so the orders are read on their index by
 * customer instead of joining each order of the company to its customer; a text that names more is too short to help.
 */
export const SEARCH_ORDER_CUSTOMERS = 100;

export const searchOrders: SearchPart = async (tx, context, text) => {
  if (!context.can("order.read")) return [];
  const range = ordersInRange(scopeFilter(context, "order.read"));
  const number = numberOf(text);
  const include = { customer: { select: { displayName: true } } };
  const exact = number ? await tx.salesOrder.findFirst({ where: { AND: [range, { number }] }, include }) : null;
  const byNumber = numberPiece(text) ? { number: { contains: text, mode: "insensitive" as const } } : null;
  const customers = byNumber ? [] : await tx.customer.findMany({ where: customerSearch(text), select: { id: true }, take: SEARCH_ORDER_CUSTOMERS });
  const rows = await tx.salesOrder.findMany({
    where: { AND: [range, byNumber ?? { customerId: { in: customers.map((customer) => customer.id) } }, exact ? { id: { not: exact.id } } : {}] },
    include,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: exact ? SEARCH_PER_KIND - 1 : SEARCH_PER_KIND,
  });
  return [...(exact ? [exact] : []), ...rows].map((row) => ({ type: "SALES_ORDER", id: row.id, label: row.number, detail: row.customer.displayName, exact: row.id === exact?.id }));
};
