import { formatDate } from "@/ui/format";
import { t } from "@/ui/messages";

/** The due date of an invoice that is still to be paid, or nothing. */
export function dueText(invoice: { status: string; isOverdue: boolean; dueAt: string | null }, company: { timeZone: string; locale: string }): string | undefined {
  if (!invoice.dueAt || !(invoice.status === "OPEN" || invoice.status === "PARTIALLY_PAID")) return undefined;
  return t(invoice.isOverdue ? "portal.invoices.overdue" : "portal.invoices.due", { date: formatDate(invoice.dueAt, company.timeZone, company.locale) });
}
