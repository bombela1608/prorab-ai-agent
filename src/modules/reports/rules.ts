import { COUNTING_PAYMENT_STATUSES, UNPAID_STATUSES } from "@/modules/finance/rules";

// The rules of the dashboard (PILOT-F7) without the database: its filters, weeks and changes. The mock API uses them too.

const DAY_MS = 86_400_000;

/** The statuses of an active order: confirmed, in progress or on hold. */
export const ACTIVE_ORDER_STATUSES = ["CONFIRMED", "IN_PROGRESS", "ON_HOLD"];
/** Payments that count as received, as `payments` takes its status filter. */
export const RECEIVED_PAYMENT_STATUSES = COUNTING_PAYMENT_STATUSES.map((status) => status.toUpperCase());
/** Invoices with a balance left, as `invoices` takes its status filter. */
export const UNPAID_INVOICE_STATUSES = UNPAID_STATUSES.map((status) => status.toUpperCase());

/**
 * The bars of the block Orders (PILOT-F7.D24), in the order of the work. COMPLETED counts the orders completed this
 * week, so the bar does not grow for ever.
 */
export const ORDER_STATUS_BARS = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "ON_HOLD", "COMPLETED"] as const;

/** The leads of the board: every status but disqualified, as `leads` takes its status filter (lead-shared BOARD_STATUSES). */
export const BOARD_LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "WON", "LOST"];

/** The weeks of the sparklines: two months, enough to see a trend, few enough for 16 small queries. */
export const DASHBOARD_WEEKS = 8;
const WEEK_DAYS = 7;

/** A calendar date plus some days, as a calendar date. */
const addCalendarDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** The Monday of the week of a calendar date. */
function mondayOf(date: string): string {
  const instant = Date.parse(`${date}T00:00:00Z`);
  // getUTCDay is 0 on Sunday; a week starts on Monday.
  const back = (new Date(instant).getUTCDay() + 6) % WEEK_DAYS;
  return new Date(instant - back * DAY_MS).toISOString().slice(0, 10);
}

/** The week of a calendar date, Monday to Sunday, as calendar days. */
export function weekOf(date: string): { from: string; to: string } {
  const from = mondayOf(date);
  return { from, to: new Date(Date.parse(`${from}T00:00:00Z`) + (WEEK_DAYS - 1) * DAY_MS).toISOString().slice(0, 10) };
}

/** The last DASHBOARD_WEEKS weeks up to `to`, the oldest first, as calendar days; the last week ends on `to`. */
export function weeksUpTo(to: string): { from: string; to: string }[] {
  const last = Date.parse(`${mondayOf(to)}T00:00:00Z`);
  return Array.from({ length: DASHBOARD_WEEKS }, (_, index) => {
    const start = last - (DASHBOARD_WEEKS - 1 - index) * WEEK_DAYS * DAY_MS;
    const end = new Date(Math.min(start + (WEEK_DAYS - 1) * DAY_MS, Date.parse(`${to}T00:00:00Z`))).toISOString().slice(0, 10);
    return { from: new Date(start).toISOString().slice(0, 10), to: end };
  });
}

/** The last day of the month of a calendar date. */
const lastOfMonth = (date: string) => addCalendarDays(`${addCalendarDays(`${date.slice(0, 8)}28`, 4).slice(0, 8)}01`, -1);

/**
 * This month so far, from the 1st to today, and the same days of last month, cut at its last day: December 1 to 21
 * against November 1 to 21; March 1 to 31 against February 1 to 28.
 */
export function monthsToCompare(today: string): { now: { from: string; to: string }; before: { from: string; to: string } } {
  const first = `${today.slice(0, 8)}01`;
  const lastMonthFirst = `${addCalendarDays(first, -1).slice(0, 8)}01`;
  const sameDay = `${lastMonthFirst.slice(0, 8)}${today.slice(8)}`;
  const end = lastOfMonth(lastMonthFirst);
  return { now: { from: first, to: today }, before: { from: lastMonthFirst, to: sameDay > end ? end : sameDay } };
}

/** The change from `before` to `now` as a fraction with 4 decimals, such as "0.1250" for 12.5% more. Null without a base. */
export function changeOf(now: bigint, before: bigint): string | null {
  if (before <= BigInt(0)) return null;
  const scaled = ((now - before) * BigInt(10_000)) / before;
  const negative = scaled < BigInt(0);
  const digits = (negative ? -scaled : scaled).toString().padStart(5, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -4)}.${digits.slice(-4)}`;
}

// The card Getting started of the dashboard (PILOT-F7.D19, #529), read by ./dashboard-start.ts and the mock.

/** The steps in their order, each with the page where it is done. */
export const GETTING_STARTED_STEPS = [
  { key: "COMPANY", path: "/settings/locations" },
  { key: "SERVICE", path: "/services" },
  { key: "TEAM", path: "/team/members" },
  { key: "CUSTOMER", path: "/leads" },
  { key: "CHAT", path: "/settings/knowledge" },
  { key: "INVOICE", path: "/invoices" },
] as const;

export type GettingStartedKey = (typeof GETTING_STARTED_STEPS)[number]["key"];
