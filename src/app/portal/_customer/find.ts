import { cache } from "react";
import { PortalInvoicesDocument, PortalQuotesDocument, type PortalInvoicesQuery, type PortalQuotesQuery } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";

// The portal schema has no quote or invoice by id for a signed-in customer, only the lists (PILOT-B7 part 1). The page
// of one record reads the list page by page until it finds it.

/** Rows read per page when looking for one record: the most that the list gives at once. */
const FIND_PAGE_SIZE = 100;
/** Pages read before giving up: a customer with more than 1,000 quotes or invoices is not expected in the pilot. */
const FIND_MAX_PAGES = 10;

/**
 * The company and one quote of the signed-in customer, or null for the quote. Cost: one portal operation per 100
 * quotes before it, at most 10, once per page load.
 */
export const findQuote = cache(async (id: string) => {
  let after: string | null = null;
  for (let pageNumber = 0; pageNumber < FIND_MAX_PAGES; pageNumber += 1) {
    const { company, quotes }: PortalQuotesQuery = await runPortalOperation(PortalQuotesDocument, { first: FIND_PAGE_SIZE, after });
    const quote = quotes.nodes.find((row) => row.id === id);
    if (quote || !quotes.pageInfo.hasNextPage || !quotes.pageInfo.endCursor) return { company, quote: quote ?? null };
    after = quotes.pageInfo.endCursor;
  }
  const { company } = await runPortalOperation(PortalQuotesDocument, { first: 1, after: null });
  return { company, quote: null };
});

/** The company and one invoice of the signed-in customer, or null for the invoice. Cost: as findQuote. */
export const findInvoice = cache(async (id: string) => {
  let after: string | null = null;
  for (let pageNumber = 0; pageNumber < FIND_MAX_PAGES; pageNumber += 1) {
    const { company, invoices }: PortalInvoicesQuery = await runPortalOperation(PortalInvoicesDocument, { first: FIND_PAGE_SIZE, after });
    const invoice = invoices.nodes.find((row) => row.id === id);
    if (invoice || !invoices.pageInfo.hasNextPage || !invoices.pageInfo.endCursor) return { company, invoice: invoice ?? null };
    after = invoices.pageInfo.endCursor;
  }
  const { company } = await runPortalOperation(PortalInvoicesDocument, { first: 1, after: null });
  return { company, invoice: null };
});
