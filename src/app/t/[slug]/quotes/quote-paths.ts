/** The list of quotes. */
export const quotesHref = (slug: string) => `/t/${encodeURIComponent(slug)}/quotes`;
/** One quote. */
export const quoteHref = (slug: string, id: string) => `${quotesHref(slug)}/${encodeURIComponent(id)}`;
/** A new quote for a customer, and for a lead of the customer when it starts from the lead. */
export const newQuoteHref = (slug: string, customerId: string, leadId?: string) =>
  `${quotesHref(slug)}/new?customer=${encodeURIComponent(customerId)}${leadId ? `&lead=${encodeURIComponent(leadId)}` : ""}`;
