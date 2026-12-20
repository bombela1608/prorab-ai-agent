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

/** The pages a row may open, as `hasPage` gives them for the person. */
export interface PaymentPages {
  invoices: boolean;
  orders: boolean;
  customers: boolean;
}

/**
 * The page a row opens. A payment has no page of its own, so it opens the invoice it paid, else the order it was taken
 * for, else its customer, where all its payments are listed; each only if the person may open that page. Null: none.
 */
export function paymentHref(slug: string, payment: LinkedPayment, pages: PaymentPages): string | null {
  const invoice = payment.allocations[0]?.invoice;
  if (invoice && pages.invoices) return invoiceHref(slug, invoice.id);
  if (payment.order && pages.orders) return orderHref(slug, payment.order.id);
  if (pages.customers) return customerHref(slug, payment.customer.id);
  return null;
}
