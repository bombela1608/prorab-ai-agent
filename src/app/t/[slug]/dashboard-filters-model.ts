import { addDays } from "@/platform/time/zones";

// The choice of period and location of the first screen (PILOT-F7.D25). The address carries it (`?period=`,
// `?location=`); a cookie of the member keeps it for the next visit without them.

export const PERIOD_PARAM = "period";
export const LOCATION_PARAM = "location";

/** The periods a person can choose, in the order the control shows them. */
export const DASHBOARD_PERIODS = ["week", "month", "last30", "quarter"] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];

/** This month: what the first screen showed before the choice existed. */
export const DEFAULT_PERIOD: DashboardPeriod = "month";

/** The days of "Last 30 days", today included. */
export const LAST_DAYS = 30;

/** Months in a quarter, which start in January, April, July and October. */
const QUARTER_MONTHS = 3;

/**
 * The cookie that keeps the choice of one member: one per membership, so people who share a browser keep their own.
 * Its path is the company's, so it goes only with the pages of that company.
 */
export const filtersCookie = (membershipId: string) => `dashboard-${membershipId}`;

/** A year: the choice stays until the member changes it. */
export const FILTERS_COOKIE_SECONDS = 365 * 24 * 60 * 60;

export const isDashboardPeriod = (value: unknown): value is DashboardPeriod => typeof value === "string" && (DASHBOARD_PERIODS as readonly string[]).includes(value);

/** The calendar days of a period, both included, that ends today. Weeks start on Monday, as the calendar's. */
export function periodDays(period: DashboardPeriod, today: string): { from: string; to: string } {
  if (period === "week") return { from: addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7)), to: today };
  if (period === "last30") return { from: addDays(today, -(LAST_DAYS - 1)), to: today };
  if (period === "quarter") {
    const month = Number(today.slice(5, 7));
    const first = month - ((month - 1) % QUARTER_MONTHS);
    return { from: `${today.slice(0, 4)}-${String(first).padStart(2, "0")}-01`, to: today };
  }
  return { from: `${today.slice(0, 8)}01`, to: today };
}

type Query = Record<string, string | string[] | undefined>;

/** The choice the cookie kept, as an address query. */
export function savedQuery(value: string | undefined): Query {
  if (!value) return {};
  const saved = new URLSearchParams(value);
  return { [PERIOD_PARAM]: saved.get(PERIOD_PARAM) ?? undefined, [LOCATION_PARAM]: saved.get(LOCATION_PARAM) ?? undefined };
}

/** The value of the cookie for a choice. */
export function savedValue(choice: { period: DashboardPeriod; locationId: string | null }): string {
  const params = new URLSearchParams({ [PERIOD_PARAM]: choice.period });
  if (choice.locationId) params.set(LOCATION_PARAM, choice.locationId);
  return params.toString();
}

/**
 * The period and location of the first screen: from the address, else from the cookie, else this month and all
 * locations. A location is kept only if it is one of `locations`, those the person may see; else all of theirs.
 */
export function dashboardChoice(address: Query, saved: Query, locations: readonly { id: string }[]): { period: DashboardPeriod; locationId: string | null } {
  const has = (name: string) => typeof address[name] === "string";
  const source = has(PERIOD_PARAM) || has(LOCATION_PARAM) ? address : saved;
  const period = isDashboardPeriod(source[PERIOD_PARAM]) ? source[PERIOD_PARAM] : DEFAULT_PERIOD;
  const asked = source[LOCATION_PARAM];
  const locationId = typeof asked === "string" && locations.some((location) => location.id === asked) ? asked : null;
  return { period, locationId };
}

/** The address of the first screen with a choice. */
export function choiceHref(base: string, choice: { period: DashboardPeriod; locationId: string | null }): string {
  const params = new URLSearchParams();
  params.set(PERIOD_PARAM, choice.period);
  if (choice.locationId) params.set(LOCATION_PARAM, choice.locationId);
  return `${base}?${params.toString()}`;
}
