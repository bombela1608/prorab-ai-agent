/** The list of quotes. */
export const quotesHref = (slug: string) => `/t/${encodeURIComponent(slug)}/quotes`;
/** One quote. */
export const quoteHref = (slug: string, id: string) => `${quotesHref(slug)}/${encodeURIComponent(id)}`;
/** A new quote for a customer. */
export const newQuoteHref = (slug: string, customerId: string) => `${quotesHref(slug)}/new?customer=${encodeURIComponent(customerId)}`;
