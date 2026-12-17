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

/** True once the page of a new order exists (MVP-F6, part new order). Links to it wait until then. */
export const NEW_ORDER_PAGE = false;

/** The page of a new order, for a customer or from a lead. Null while it does not exist. */
export function newOrderHref(slug: string, from: { customer?: string; lead?: string } = {}): string | null {
  if (!NEW_ORDER_PAGE) return null;
  const query = new URLSearchParams(Object.entries(from).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
  return `${ordersHref(slug)}/new${query ? `?${query}` : ""}`;
}
