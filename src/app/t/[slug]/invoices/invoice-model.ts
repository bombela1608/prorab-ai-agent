import type { InvoiceFieldsFragment, InvoiceStatus } from "@/generated/graphql/staff";
import { calculatePrice } from "@/modules/catalog/pricing";
import { CONTACT_SETTING, contactOf } from "@/modules/company/contact";
import { COUNTING_PAYMENT_STATUSES } from "@/modules/finance/rules";
import { dateInZone } from "@/platform/time/zones";
import { formatCalendarDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { DAY_MS } from "@/platform/time/units";

// What the invoice pages show and offer (MVP-F9). The rules are those of MVP-B8; the server decides, these only show.

export type Invoice = InvoiceFieldsFragment;

/** The views of the list, each with its filter. */
export const INVOICE_VIEWS = {
  overdue: { overdue: true },
  open: { status: ["OPEN", "PARTIALLY_PAID"] },
  drafts: { status: ["DRAFT"] },
  paid: { status: ["PAID"] },
  all: {},
} satisfies Record<string, { status?: InvoiceStatus[]; overdue?: boolean }>;
export type InvoiceView = keyof typeof INVOICE_VIEWS;
export const VIEW_PARAM = "view";
// Own keys only: `in` is also true for names of every object, such as ?view=toString (#156).
export const isInvoiceView = (value: unknown): value is InvoiceView => typeof value === "string" && Object.hasOwn(INVOICE_VIEWS, value);

/** The address of the open invoices due on one calendar day (PILOT-F7.D17). */
export const DUE_PARAM = "due";

/** The filter of a view, with the day the invoices are due and the location when the address names them (#433). */
export function viewVariables(
  view: InvoiceView,
  due: string | null,
  locationId: string | null = null,
): { status?: InvoiceStatus[]; overdue?: boolean; due?: { from: string; to: string }; locationId?: string } {
  return { ...INVOICE_VIEWS[view], ...(due ? { due: { from: due, to: due } } : {}), ...(locationId ? { locationId } : {}) };
}

/** The list opens with Overdue if there are any, otherwise with Open. */
export function firstView(overdue: number): InvoiceView {
  return overdue > 0 ? "overdue" : "open";
}

/** An invoice is due 14 days after it is issued. See "Invoice due" in docs/milestones/README.md#values. */
export const DUE_DAYS = 14;

const dayText = (date: string) => formatCalendarDate(date);

/** The due date, and how many days it is late: "June 20, 2026 · 5 days late". */
export function dueText(invoice: { dueAt?: string | null; isOverdue: boolean }, zone: string, now: number): string {
  if (!invoice.dueAt) return "";
  const due = dateInZone(new Date(invoice.dueAt), zone);
  if (!invoice.isOverdue) return dayText(due);
  const late = Math.round((Date.parse(`${dateInZone(new Date(now), zone)}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / DAY_MS);
  return t("invoices.late", { date: dayText(due), days: late });
}

/** The day an invoice issued now is due, in the time zone of its location (invoiceZone), as the server sets it. */
export function dueOnIssue(zone: string, now: number): string {
  const today = dateInZone(new Date(now), zone);
  return dayText(new Date(Date.parse(`${today}T12:00:00Z`) + DUE_DAYS * DAY_MS).toISOString().slice(0, 10));
}

/** Is the money of a payment counted, on an invoice or for its order? The same statuses as on the server. */
function counts(payment: { status: string }): boolean {
  return COUNTING_PAYMENT_STATUSES.includes(payment.status.toLowerCase());
}

/**
 * The final document as it will be issued: each line with its tax, the totals, the money taken for the order before,
 * which goes on the invoice, and the balance that is left. The PDF is made only after the issue, so the page draws it.
 */
export function issuePreview(invoice: Invoice) {
  const priced = calculatePrice(
    invoice.lines.map((line) => ({ quantity: line.quantity, unitPrice: BigInt(line.unitPrice.amount), discount: BigInt(line.discount?.amount ?? 0), taxRate: line.taxRate })),
  );
  const taken = (invoice.order?.payments ?? []).filter(counts).reduce((sum, payment) => sum + BigInt(payment.unallocated.amount), BigInt(0));
  const paid = taken < priced.total ? taken : priced.total;
  return {
    lines: invoice.lines.map((line, index) => ({ ...line, tax: priced.lines[index].tax, gross: priced.lines[index].total + priced.lines[index].tax })),
    subtotal: priced.subtotal,
    tax: priced.tax,
    total: priced.total,
    paid,
    balance: priced.total - paid,
  };
}

/** The main email of the customer, where an issued invoice goes, or null. */
export function mainEmail(customer: Invoice["customer"]): string | null {
  const emails = customer.contacts.filter((contact) => contact.kind === "EMAIL");
  return (emails.find((contact) => contact.isPrimary) ?? emails[0])?.value ?? null;
}

type LocationChoice = { id: string; name: string; createdAt: string; address?: unknown | null };

/**
 * The location of an invoice: the one of its order, otherwise the oldest one of the company, as the server issues it
 * (`locationOfInvoice` in src/modules/finance/billing.ts: created first, then by id).
 */
export function locationOf(invoice: Invoice, locations: readonly LocationChoice[]) {
  if (invoice.order?.location) return invoice.order.location;
  return oldestOf(locations);
}

/** The location the server takes for an invoice without an order: created first, then by id. */
function oldestOf<Location extends { id: string; createdAt: string }>(locations: readonly Location[]): Location | null {
  return [...locations].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0] ?? null;
}

/**
 * The time zone of an invoice: that of its location, as `locationOf` finds it. The server sets the due date at the end of
 * a day there, so its date and lateness are read there too (#156). `fallback`, the company's zone, is for no location.
 */
export function invoiceZone(
  invoice: { order?: { location?: { timeZone: string } | null } | null },
  locations: readonly { id: string; createdAt: string; timeZone: string }[],
  fallback: string,
): string {
  if (invoice.order) return invoice.order.location?.timeZone ?? fallback;
  return oldestOf(locations)?.timeZone ?? fallback;
}

/** The phone and email of the company for the document, in this order, when it gave them (#243). */
export function contactLines(settings: readonly { key: string; value: unknown }[]): string[] {
  const contact = contactOf(settings.find((setting) => setting.key === CONTACT_SETTING)?.value);
  return [contact.phone, contact.email].filter(Boolean);
}

/** The sum of the payments on an invoice whose money counts, as on the server: not failed and not taken back. */
export function paidOn(invoice: Invoice): bigint {
  return invoice.payments
    .filter(counts)
    .flatMap((payment) => payment.allocations.filter((part) => part.invoice.id === invoice.id))
    .reduce((sum, part) => sum + BigInt(part.amount.amount), BigInt(0));
}
