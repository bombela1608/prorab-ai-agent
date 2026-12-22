import { readLeads, readPipelines } from "@/modules/crm";
import { dueByDay, oldestLocationId, readTopUnpaid, sumOfInvoiceBalances, sumOfPayments } from "@/modules/finance";
import { readOrders } from "@/modules/orders";
import { ordersHeldLong } from "@/modules/orders/attention";
import { readAppointments } from "@/modules/schedule/queries";
import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { readRecentActivity } from "./activity";
import { readAttention } from "./attention";
import { readTeamToday } from "./team-today";
import { readNewCustomers, readTopCustomers } from "./dashboard-customers";
import { addDays, dateInZone, dayInZone, isCalendarDate, zonedToUtcOrThrow } from "@/platform/time/zones";
import { ACTIVE_ORDER_STATUSES, BOARD_LEAD_STATUSES, changeOf, ORDER_STATUS_BARS, RECEIVED_PAYMENT_STATUSES, UNPAID_INVOICE_STATUSES, weekOf, weeksUpTo } from "./rules";

export { ACTIVE_ORDER_STATUSES, BOARD_LEAD_STATUSES, changeOf, DASHBOARD_WEEKS, ORDER_STATUS_BARS, weekOf, RECEIVED_PAYMENT_STATUSES, UNPAID_INVOICE_STATUSES, weeksUpTo } from "./rules";

// `ownerDashboard` of PILOT-F7. Each number is read by the query of the list that it opens, with the same filters, so
// the number and the list cannot differ ("Decided" in docs/milestones/pilot/frontend.md#pilot-f7).

/** The longest period of the dashboard: a year, in a leap year. Longer periods are reports of v1.0. */
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

/** The days of the block Conversion, today included (PILOT-F7.D16). */
export const CONVERSION_DAYS = 30;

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

/**
 * The numbers of the dashboard for a period of calendar days and, if given, one location. A number is null if the person
 * may not open its list. New leads are of all locations, because a lead has no location.
 * Cost: one transaction for the company and its oldest location, then the counts and sums at the same time, one per
 * number the person may see (revenue and new leads twice, for the change). "Needs attention" (./attention.ts), today's
 * visits, the weeks, the pipeline, the top unpaid invoices of the block "Unpaid" (D8) and the recent activity (D10) are
 * read only if the operation asks for them; the weeks cost one sum of payments and one count of leads per week, 16 in
 * all, read a week at a time so they hold at most two connections; the pipeline costs the read of the pipelines and one
 * count per stage of the first, one at a time; cash this week costs the zone of the location, the locations and one sum of
 * balances per day, 7 in all (D17); the conversion three counts of leads (D16); the orders by status (D24) one count per status, one at a time, and the
 * orders on hold with their history for those held long; team today (D22) five queries in one transaction; the
 * customers (D23) two counts, one grouped sum and the read of at most five customers.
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
  // A person limited to some locations may choose only those (D25); their lists would show nothing of another one.
  const reach = context.access?.locationIds ?? null;
  if (locationId !== null && reach !== null && !reach.includes(locationId)) throw new AppError("FORBIDDEN", "The location is outside the locations of the person.");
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
  const leadsIn = async (range: { from: Date; to: Date }) => (await readLeads(context, { filter: { period: instants(range) } }, { countOnly: true })).totalCount ?? 0;
  const newLeads = async () => {
    if (!context.can("lead.read")) return { newLeads: null, newLeadsChange: null };
    const [now, before] = await Promise.all([leadsIn(period), leadsIn(periodOfDays(periodBefore(asked, period.days), company.timeZone))]);
    return { newLeads: now, newLeadsChange: changeOf(BigInt(now), BigInt(before)) };
  };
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

  const weeks = async () => {
    const rows = [];
    for (const week of weeksUpTo(asked.to)) {
      const range = periodOfDays(week, company.timeZone);
      const [sum, leads] = await Promise.all([
        context.can("payment.read") ? sumOfPayments(context, { status: RECEIVED_PAYMENT_STATUSES, locationId, period: instants(range) }, known) : null,
        context.can("lead.read") ? leadsIn(range) : null,
      ]);
      rows.push({ start: week.from, revenue: sum === null ? null : money(sum), newLeads: leads });
    }
    return rows;
  };

  // The list each bar opens: the leads page as a list of one stage, with the board's pipeline and statuses.
  const pipeline = async () => {
    if (!context.can("lead.read")) return null;
    const [first] = await readPipelines(context);
    if (!first) return [];
    const rows = [];
    for (const stage of first.stages) {
      const filter = { pipelineId: first.id, status: BOARD_LEAD_STATUSES, stageId: stage.id };
      rows.push({ stage, count: (await readLeads(context, { filter }, { countOnly: true })).totalCount ?? 0 });
    }
    return rows;
  };

  // Cash this week (D17): Monday to Sunday in the zone of the location, or of the company without one.
  const cashWeek = async () => {
    if (!context.can("invoice.read")) return null;
    const zone = locationId ? ((await withTenant(context.tenantId, (tx) => tx.location.findUnique({ where: { id: locationId }, select: { timeZone: true } })))?.timeZone ?? company.timeZone) : company.timeZone;
    const today = dateInZone(context.now, zone);
    const monday = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
    const days = await dueByDay(context, { due: { from: monday, to: addDays(monday, 6) }, locationId }, known);
    return days.map((day) => ({ date: day.date, amount: money(day.amount) }));
  };

  // Conversion (D16): the last 30 days to today in the company's zone, each count that of its leads list.
  const conversion = async () => {
    if (!context.can("lead.read")) return null;
    const to = dateInZone(context.now, company.timeZone);
    const from = addDays(to, -(CONVERSION_DAYS - 1));
    const created = instants(periodOfDays({ from, to }, company.timeZone));
    const count = async (filter: Record<string, unknown>) => (await readLeads(context, { filter: { period: created, ...filter } }, { countOnly: true })).totalCount ?? 0;
    const [all, quoted, won] = await Promise.all([count({}), context.can("quote.read") ? count({ quoted: true }) : null, count({ status: ["WON"] })]);
    return { from, to, leads: all, quoted, won };
  };

  // PILOT-F7.D24: a bar per status, each the count of the orders list of that status; completed ones of this week in the
  // zone of the company. On hold also counts the orders held long, which "Needs attention" lists.
  const orderStatuses = async () => {
    if (!context.can("order.read")) return null;
    const week = periodOfDays(weekOf(dayInZone(context.now, company.timeZone).date), company.timeZone);
    const rows = [];
    for (const status of ORDER_STATUS_BARS) {
      const completedIn = status === "COMPLETED" ? instants(week) : null;
      const count = (await readOrders(context, { filter: { status: [status], locationId, completedIn } }, { countOnly: true })).totalCount ?? 0;
      const waiting = status === "ON_HOLD" && count > 0 ? (await withTenant(context.tenantId, (tx) => ordersHeldLong(tx, context, locationId))).length : 0;
      rows.push({ status, count, waiting, completedFrom: completedIn?.from ?? null, completedTo: completedIn?.to ?? null });
    }
    return rows;
  };

  const [received, active, leads, owed] = await Promise.all([revenue(), activeOrders(), newLeads(), unpaid()]);
  const dashboard: Record<string, unknown> = { ...received, activeOrders: active, ...leads, ...owed };
  Object.defineProperty(dashboard, "attention", { enumerable: true, get: () => readAttention(context, { locationId, known }) });
  // The block "Unpaid" (D8), read only when asked.
  Object.defineProperty(dashboard, "topUnpaid", { enumerable: true, get: () => (context.can("invoice.read") ? readTopUnpaid(context, { locationId }, known) : []) });
  // The block Activity (D10), read only when asked; a field with an argument, so a function of it.
  dashboard.recentActivity = (first: number | null | undefined) => readRecentActivity(context, { locationId, known }, first);
  // Read only when asked: the start page reads today's visits with their own operation.
  Object.defineProperty(dashboard, "today", { enumerable: true, get: today });
  Object.defineProperty(dashboard, "weeks", { enumerable: true, get: weeks });
  Object.defineProperty(dashboard, "pipeline", { enumerable: true, get: pipeline });
  Object.defineProperty(dashboard, "cashWeek", { enumerable: true, get: cashWeek });
  Object.defineProperty(dashboard, "conversion", { enumerable: true, get: conversion });
  Object.defineProperty(dashboard, "orderStatuses", { enumerable: true, get: orderStatuses });
  // The block Team today (D22): today, whatever the period; see ./team-today.ts for its cost.
  Object.defineProperty(dashboard, "teamToday", { enumerable: true, get: () => readTeamToday(context, locationId) });
  // The block Customers (D23): this month and the last 90 days, whatever the period; see ./dashboard-customers.ts.
  const days = (range: { from: string; to: string }) => periodOfDays(range, company.timeZone);
  Object.defineProperty(dashboard, "newCustomers", { enumerable: true, get: () => readNewCustomers(context, { zone: company.timeZone, days }) });
  Object.defineProperty(dashboard, "topCustomers", {
    enumerable: true,
    get: async () => (await readTopCustomers(context, { zone: company.timeZone, days, locationId, known }))?.map((row) => ({ ...row, amount: money(row.amount) })) ?? null,
  });
  return dashboard;
}
