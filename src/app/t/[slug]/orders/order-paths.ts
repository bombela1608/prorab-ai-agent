import { ACTIVE_ORDER_STATUSES } from "@/modules/reports/rules";
import { LOCATION_FILTER_PARAM, withQuery } from "../list-filters";
import type { SalesOrderFilter, SalesOrderStatus } from "@/generated/graphql/staff";

/** The views of the order list, each with its filter. "To confirm" shows when each order is cancelled. */
export const ORDER_VIEWS = {
  open: { status: ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "ON_HOLD"] },
  toConfirm: { status: ["REQUESTED"] },
  needsVisit: { needsVisit: true },
  done: { status: ["COMPLETED", "CLOSED"] },
  all: {},
} satisfies Record<string, SalesOrderFilter>;

export type OrderView = keyof typeof ORDER_VIEWS;
export const VIEW_PARAM = "view";
export const SEARCH_PARAM = "search";
export const isOrderView = (value: unknown): value is OrderView => typeof value === "string" && value in ORDER_VIEWS;

/** One status of the list, chosen in the view "All" or opened from a bar of the dashboard (PILOT-F7.D24). */
export const STATUS_PARAM = "status";
/** Orders completed in a period, as the bar "Completed" of the dashboard opens them: two instants, ISO 8601. */
export const COMPLETED_FROM_PARAM = "completedFrom";
export const COMPLETED_TO_PARAM = "completedTo";
/** The statuses a person can choose, in the order of the work. */
export const ORDER_STATUSES: readonly SalesOrderStatus[] = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CLOSED", "CANCELLED"];
export const isOrderStatus = (value: unknown): value is SalesOrderStatus => typeof value === "string" && (ORDER_STATUSES as readonly string[]).includes(value);
const isInstant = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

/**
 * The active orders of the dashboard as one choice of the status filter (#433): confirmed, in progress or on hold, as
 * ACTIVE_ORDER_STATUSES of src/modules/reports counts them.
 */
export const ACTIVE_STATUS = "ACTIVE";
export const ACTIVE_STATUSES = ACTIVE_ORDER_STATUSES as SalesOrderStatus[];

/** The filter of the list in the URL: the statuses and the period of completion, each null when absent or not valid. */
export function statusFilterOf(query: Record<string, string | string[] | undefined>): { status: SalesOrderStatus[] | null; completedIn: { from: string; to: string } | null } {
  const value = query[STATUS_PARAM];
  const status = value === ACTIVE_STATUS ? ACTIVE_STATUSES : isOrderStatus(value) ? [value] : null;
  const from = query[COMPLETED_FROM_PARAM];
  const to = query[COMPLETED_TO_PARAM];
  return { status, completedIn: isInstant(from) && isInstant(to) ? { from, to } : null };
}

export const ordersHref = (slug: string) => `/t/${encodeURIComponent(slug)}/orders`;
/**
 * The list "All" of one status, or of the active ones, and for completed orders the period of completion (PILOT-F7.D24),
 * at the location chosen on the dashboard (#433).
 */
export function statusListHref(slug: string, status: SalesOrderStatus | typeof ACTIVE_STATUS, completedIn: { from: string; to: string } | null = null, locationId: string | null = null): string {
  return withQuery(ordersHref(slug), {
    [VIEW_PARAM]: "all",
    [STATUS_PARAM]: status,
    [COMPLETED_FROM_PARAM]: completedIn?.from,
    [COMPLETED_TO_PARAM]: completedIn?.to,
    [LOCATION_FILTER_PARAM]: locationId,
  });
}
export const orderHref = (slug: string, id: string) => `${ordersHref(slug)}/${encodeURIComponent(id)}`;
/** Opens "Plan visit" of an order at once, as "Plan visit" of an accepted quote leads there (PILOT-F4). */
export const PLAN_PARAM = "plan";
export const PLAN_VISIT = "visit";
export const planVisitHref = (slug: string, id: string) => `${orderHref(slug, id)}?${PLAN_PARAM}=${PLAN_VISIT}`;

/** True once the page of a new order exists (MVP-F6, part new order). */
export const NEW_ORDER_PAGE = true;

/** Query parameters of the new order page: a time and employee chosen in the calendar. */
export const AT_PARAM = "at";
export const EMPLOYEE_PARAM = "employee";

/** The page of a new order, for a customer, from a lead, or at a free time of an employee. Null while it does not exist. */
export function newOrderHref(slug: string, from: { customer?: string; lead?: string; at?: string; employee?: string } = {}): string | null {
  if (!NEW_ORDER_PAGE) return null;
  const query = new URLSearchParams(Object.entries(from).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
  return `${ordersHref(slug)}/new${query ? `?${query}` : ""}`;
}
