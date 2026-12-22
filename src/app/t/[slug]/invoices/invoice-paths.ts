import { LOCATION_FILTER_PARAM, withQuery } from "../list-filters";
import { DUE_PARAM, VIEW_PARAM, type InvoiceView } from "./invoice-model";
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
 * The open invoices due on one calendar day (PILOT-F7.D17), at the location chosen on the dashboard, so the list shows
 * what the bar sums (review of #537, #433).
 */
export const invoicesDueHref = (slug: string, date: string, locationId: string | null = null) =>
  withQuery(invoicesHref(slug), { [DUE_PARAM]: date, [LOCATION_FILTER_PARAM]: locationId });
/** A view of the list at a location, as a number of the dashboard opens it (#433). */
export const invoicesViewHref = (slug: string, view: InvoiceView, locationId: string | null = null) =>
  withQuery(invoicesHref(slug), { [VIEW_PARAM]: view, [LOCATION_FILTER_PARAM]: locationId });
