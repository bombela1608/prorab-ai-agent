import { cache } from "react";
import { PortalQuoteDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";

// The company and the quote of a link, read once per page load: the title and the page share them, so the first
// opening is stored and counted once.

export const loadQuotePage = cache((token: string) => runPortalOperation(PortalQuoteDocument, { token }));

export type QuotePageData = Awaited<ReturnType<typeof loadQuotePage>>;
export type PortalQuote = NonNullable<QuotePageData["quoteByToken"]>;

