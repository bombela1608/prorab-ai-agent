import { customerHref } from "./customers/customer-paths";
import { invoiceHref } from "./invoices/invoice-paths";
import { orderHref } from "./orders/order-paths";

// The block "Recent payments" of the dashboard (PILOT-F7.D9). Its rows come from the payments list, with these filters.

/** How many payments the block shows. */
export const RECENT_PAYMENTS_MAX = 5;
/** How far back the block looks. */
export const RECENT_PAYMENTS_DAYS = 30;
/** Money that came in: received, partly given back, or disputed. A disputed one shows the word. */
export const RECENT_PAYMENT_STATUSES = ["SUCCEEDED", "PARTIALLY_REFUNDED", "DISPUTED"] as const;

const DAY_MS = 86_400_000;

/** The last RECENT_PAYMENTS_DAYS days up to now. */
export function recentPaymentsPeriod(now: number): { from: string; to: string } {
  return { from: new Date(now - RECENT_PAYMENTS_DAYS * DAY_MS).toISOString(), to: new Date(now).toISOString() };
}

interface LinkedPayment {
  customer: { id: string };
  order?: { id: string } | null;
  allocations: { invoice: { id: string } }[];
}

/**
 * The page a row opens. A payment has no page of its own, so it opens the invoice it paid, else the order it was taken
 * for, else its customer, where all its payments are listed.
 */
export function paymentHref(slug: string, payment: LinkedPayment): string {
  const invoice = payment.allocations[0]?.invoice;
  if (invoice) return invoiceHref(slug, invoice.id);
  if (payment.order) return orderHref(slug, payment.order.id);
  return customerHref(slug, payment.customer.id);
}
