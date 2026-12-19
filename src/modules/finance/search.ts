import { scopeFilter } from "@/platform/permissions";
import { numberOf, numberPiece, SEARCH_PER_KIND, type SearchPart } from "@/modules/search/parts";
import { invoicesInRange, oldestLocationId } from "./queries";

// The part of invoices in the search (PILOT-B10): issued invoices by number or by the name of the customer.

export const searchInvoices: SearchPart = async (tx, context, text) => {
  if (!context.can("invoice.read")) return [];
  const range = invoicesInRange(scopeFilter(context, "invoice.read"), await oldestLocationId(tx));
  const number = numberOf(text);
  const include = { customer: { select: { displayName: true } } };
  const exact = number ? await tx.invoice.findFirst({ where: { AND: [range, { number }] }, include }) : null;
  const rows = await tx.invoice.findMany({
    where: {
      AND: [
        range,
        // A draft has no number yet; it is found on its customer's page.
        { number: { not: null } },
        numberPiece(text) ? { number: { contains: text, mode: "insensitive" } } : { customer: { displayName: { contains: text, mode: "insensitive" } } },
        exact ? { id: { not: exact.id } } : {},
      ],
    },
    include,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: exact ? SEARCH_PER_KIND - 1 : SEARCH_PER_KIND,
  });
  return [...(exact ? [exact] : []), ...rows].map((row) => ({ type: "INVOICE", id: row.id, label: row.number!, detail: row.customer.displayName, exact: row.id === exact?.id }));
};
