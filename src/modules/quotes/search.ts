import { customerSearch } from "@/modules/crm/queries";
import { scopeFilter } from "@/platform/permissions";
import { numberOf, numberPiece, SEARCH_PER_KIND, type SearchPart } from "@/modules/search/parts";
import { quotesInRange } from "./range";

// The part of quotes in the search (PILOT-B10): by number, or by the name, phone or email of the customer, in the range
// of quote.read as the quote pages read it. A revision that a newer one replaced is left out: a number is one line.

/** The customers whose quotes the search looks at, as for orders: a text that names more is too short to help. */
export const SEARCH_QUOTE_CUSTOMERS = 100;

/** Only the current revision of a number. */
const CURRENT = { status: { not: "superseded" } };

export const searchQuotes: SearchPart = async (tx, context, text) => {
  if (!context.can("quote.read")) return [];
  const range = quotesInRange(scopeFilter(context, "quote.read"));
  const number = numberOf(text);
  const include = { customer: { select: { displayName: true } } };
  const exact = number ? await tx.quote.findFirst({ where: { AND: [range, CURRENT, { number }] }, include }) : null;
  const byNumber = numberPiece(text) ? { number: { contains: text, mode: "insensitive" as const } } : null;
  const customers = byNumber ? [] : await tx.customer.findMany({ where: customerSearch(text), select: { id: true }, take: SEARCH_QUOTE_CUSTOMERS });
  const rows = await tx.quote.findMany({
    where: { AND: [range, CURRENT, byNumber ?? { customerId: { in: customers.map((customer) => customer.id) } }, exact ? { id: { not: exact.id } } : {}] },
    include,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: exact ? SEARCH_PER_KIND - 1 : SEARCH_PER_KIND,
  });
  return [...(exact ? [exact] : []), ...rows].map((row) => ({ type: "QUOTE", id: row.id, label: row.number, detail: row.customer.displayName, exact: row.id === exact?.id }));
};
