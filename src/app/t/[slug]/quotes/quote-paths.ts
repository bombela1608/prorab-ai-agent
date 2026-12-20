/** The list of quotes. */
export const quotesHref = (slug: string) => `/t/${encodeURIComponent(slug)}/quotes`;
/** One quote. */
export const quoteHref = (slug: string, id: string) => `${quotesHref(slug)}/${encodeURIComponent(id)}`;
