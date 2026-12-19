import { calendarPath, VISIT_PARAM } from "./calendar/calendar-paths";
import { customerHref } from "./customers/customer-paths";
import { conversationHref } from "./inbox/inbox-shared";
import { invoiceHref } from "./invoices/invoice-paths";
import { leadHref } from "./leads/lead-shared";
import { orderHref } from "./orders/order-paths";

// The page of a record that a notice or a search result names, by its subject type (docs/api: SubjectType).

/** The page of each type that has one. Quotes join with PILOT-F4. */
const PAGES: Readonly<Record<string, (slug: string, id: string) => string>> = {
  CUSTOMER: customerHref,
  LEAD: leadHref,
  SALES_ORDER: orderHref,
  // A visit opens in its panel in the calendar.
  APPOINTMENT: (slug, id) => `${calendarPath(slug)}?${VISIT_PARAM}=${encodeURIComponent(id)}`,
  INVOICE: invoiceHref,
  CONVERSATION: (slug, id) => conversationHref(slug, id),
};

/** The page of a record, or null for a type without one. */
export function recordHref(slug: string, record: { type: string; id: string }): string | null {
  return PAGES[record.type]?.(slug, record.id) ?? null;
}
