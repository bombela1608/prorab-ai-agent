/** The list of invoices. */
export const invoicesHref = (slug: string) => `/t/${encodeURIComponent(slug)}/invoices`;
/** One invoice. */
export const invoiceHref = (slug: string, id: string) => `${invoicesHref(slug)}/${encodeURIComponent(id)}`;
/** A new invoice, for a customer or from an order with something left to bill. */
export function newInvoiceHref(slug: string, from: { customer?: string; order?: string } = {}): string {
  const query = new URLSearchParams(Object.entries(from).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
  return `${invoicesHref(slug)}/new${query ? `?${query}` : ""}`;
}
/**
 * The open invoices due on one calendar day (PILOT-F7.D17). The start page has no location filter yet; when it gets one,
 * the link must carry the location too, so the list shows what the bar sums (review of #537).
 */
export const invoicesDueHref = (slug: string, date: string) => `${invoicesHref(slug)}?due=${encodeURIComponent(date)}`;
