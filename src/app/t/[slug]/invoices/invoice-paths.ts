/** The list of invoices. */
export const invoicesHref = (slug: string) => `/t/${encodeURIComponent(slug)}/invoices`;
/** One invoice. */
export const invoiceHref = (slug: string, id: string) => `${invoicesHref(slug)}/${encodeURIComponent(id)}`;
/** A new invoice, for a customer or from an order with something left to bill. */
export function newInvoiceHref(slug: string, from: { customer?: string; order?: string } = {}): string {
  const query = new URLSearchParams(Object.entries(from).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
  return `${invoicesHref(slug)}/new${query ? `?${query}` : ""}`;
}
