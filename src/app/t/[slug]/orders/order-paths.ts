import type { SalesOrderFilter } from "@/generated/graphql/staff";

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

export const ordersHref = (slug: string) => `/t/${encodeURIComponent(slug)}/orders`;
export const orderHref = (slug: string, id: string) => `${ordersHref(slug)}/${encodeURIComponent(id)}`;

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
