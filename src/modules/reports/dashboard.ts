import { readLeads } from "@/modules/crm";
import { COUNTING_PAYMENT_STATUSES, oldestLocationId, readTopUnpaid, sumOfInvoiceBalances, sumOfPayments, UNPAID_STATUSES } from "@/modules/finance";
import { readOrders } from "@/modules/orders";
import { readAppointments } from "@/modules/schedule/queries";
import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { readRecentActivity } from "./activity";
import { readAttention } from "./attention";
import { dayInZone, isCalendarDate, zonedToUtcOrThrow } from "@/platform/time/zones";

// `ownerDashboard` of PILOT-F7. Each number is read by the query of the list that it opens, with the same filters, so
// the number and the list cannot differ ("Decided" in docs/milestones/pilot/frontend.md#pilot-f7).

/** The statuses of an active order: confirmed, in progress or on hold. */
export const ACTIVE_ORDER_STATUSES = ["CONFIRMED", "IN_PROGRESS", "ON_HOLD"];
/** Payments that count as received, as `payments` takes its status filter. */
export const RECEIVED_PAYMENT_STATUSES = COUNTING_PAYMENT_STATUSES.map((status) => status.toUpperCase());
/** Invoices with a balance left, as `invoices` takes its status filter. */
export const UNPAID_INVOICE_STATUSES = UNPAID_STATUSES.map((status) => status.toUpperCase());
/** The longest period of the dashboard: a year, in a leap year. Longer periods are reports of v1.0. */
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

/** The day after a calendar date, as a calendar date. */
const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The instants of a period of calendar days, both days included, in the time zone of the company. */
export function periodOfDays(period: { from: string; to: string }, zone: string): { from: Date; to: Date; days: number } {
  if (!isCalendarDate(period.from) || !isCalendarDate(period.to)) throw new AppError("VALIDATION", "The period needs two dates.");
  const days = Math.round((Date.parse(period.to) - Date.parse(period.from)) / DAY_MS) + 1;
  if (days < 1) throw new AppError("VALIDATION", "The period ends before it starts.");
  if (days > MAX_DAYS) throw new AppError("VALIDATION", `The period is longer than ${MAX_DAYS} days.`);
  return { from: zonedToUtcOrThrow(period.from, "00:00", zone), to: zonedToUtcOrThrow(nextDay(period.to), "00:00", zone), days };
}

/** The period of the same number of days right before `period`. */
function periodBefore(period: { from: string; to: string }, days: number): { from: string; to: string } {
  const to = new Date(Date.parse(`${period.from}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  return { from, to };
}

/** The change from `before` to `now` as a fraction with 4 decimals, such as "0.1250" for 12.5% more. Null without a base. */
export function changeOf(now: bigint, before: bigint): string | null {
  if (before <= BigInt(0)) return null;
  const scaled = ((now - before) * BigInt(10_000)) / before;
  const negative = scaled < BigInt(0);
  const digits = (negative ? -scaled : scaled).toString().padStart(5, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -4)}.${digits.slice(-4)}`;
}

/**
 * The numbers of the dashboard for a period of calendar days and, if given, one location. A number is null if the person
 * may not open its list. New leads are of all locations, because a lead has no location.
 * Cost: one transaction for the company and its oldest location, then the counts and sums at the same time, one per
 * number the person may see (revenue twice, for the change). "Needs attention" (./attention.ts) and today's visits are
 * read only if the operation asks for them, and so are the top unpaid invoices of the block "Unpaid" (D8) and the recent
 * activity (D10).
 */
export async function readOwnerDashboard(context: RequestContext, args: Record<string, unknown>) {
  scopeFilter(context, "report.read");
  const { company, oldest } = await withTenant(context.tenantId, async (tx) => ({
    company: await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { timeZone: true, currency: true } }),
    oldest: await oldestLocationId(tx),
  }));
  const known = { oldest };
  const asked = args.period as { from: string; to: string };
  const period = periodOfDays(asked, company.timeZone);
  const locationId = args.locationId == null ? null : String(args.locationId);
  if (locationId !== null && !isUuid(locationId)) throw new AppError("VALIDATION", "The location id is not valid.");
  const money = (amount: bigint) => ({ amount, currency: company.currency });
  const instants = (range: { from: Date; to: Date }) => ({ from: range.from.toISOString(), to: range.to.toISOString() });

  const revenue = async () => {
    if (!context.can("payment.read")) return { revenue: null, revenueChange: null };
    const received = (range: { from: Date; to: Date }) => sumOfPayments(context, { status: RECEIVED_PAYMENT_STATUSES, locationId, period: instants(range) }, known);
    const [now, before] = await Promise.all([received(period), received(periodOfDays(periodBefore(asked, period.days), company.timeZone))]);
    return { revenue: money(now), revenueChange: changeOf(now, before) };
  };
  const activeOrders = async () =>
    context.can("order.read") ? ((await readOrders(context, { filter: { status: ACTIVE_ORDER_STATUSES, locationId } }, { countOnly: true })).totalCount ?? 0) : null;
  const newLeads = async () => (context.can("lead.read") ? ((await readLeads(context, { filter: { period: instants(period) } }, { countOnly: true })).totalCount ?? 0) : null);
  const unpaid = async () => {
    if (!context.can("invoice.read")) return { unpaid: null, overdue: null };
    const [open, late] = await Promise.all([
      sumOfInvoiceBalances(context, { status: UNPAID_INVOICE_STATUSES, locationId }, known),
      sumOfInvoiceBalances(context, { overdue: true, locationId }, known),
    ]);
    return { unpaid: money(open), overdue: money(late) };
  };
  const today = async () => {
    if (!context.can("schedule.read")) return [];
    const day = dayInZone(context.now, company.timeZone);
    return (await readAppointments(context, { period: { from: day.from, to: day.to }, locationId })).nodes;
  };

  const [received, active, leads, owed] = await Promise.all([revenue(), activeOrders(), newLeads(), unpaid()]);
  const dashboard: Record<string, unknown> = { ...received, activeOrders: active, newLeads: leads, ...owed };
  Object.defineProperty(dashboard, "attention", { enumerable: true, get: () => readAttention(context, { locationId, known }) });
  // The block "Unpaid" (D8), read only when asked.
  Object.defineProperty(dashboard, "topUnpaid", { enumerable: true, get: () => (context.can("invoice.read") ? readTopUnpaid(context, { locationId }, known) : []) });
  // The block Activity (D10), read only when asked; a field with an argument, so a function of it.
  dashboard.recentActivity = (first: number | null | undefined) => readRecentActivity(context, { locationId, known }, first);
  // Read only when asked: the start page reads today's visits with their own operation.
  Object.defineProperty(dashboard, "today", { enumerable: true, get: today });
  return dashboard;
}
