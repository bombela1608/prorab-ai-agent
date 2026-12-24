import { invoicesViewHref } from "./invoices/invoice-paths";
import { funnelHref } from "./leads/lead-shared";
import { FROM_DAY_PARAM, LOCATION_FILTER_PARAM, TO_DAY_PARAM, withQuery } from "./list-filters";
import { ACTIVE_STATUS, statusListHref } from "./orders/order-paths";

/** The list each number of the dashboard opens. */
export interface NumberHrefs {
  revenue: string;
  activeOrders: string;
  newLeads: string;
  unpaid: string;
}

/**
 * The lists of the four numbers with the same period and location, so each number equals its list (#433, F7 done when
 * 2): the payments received on the days, the active orders, the leads created on the days (of all locations, as a lead
 * has no location), and the open invoices. Active orders and Unpaid are of now, so they take no period.
 */
export function numberHrefs(slug: string, days: { from: string; to: string }, locationId: string | null): NumberHrefs {
  return {
    revenue: withQuery(`/t/${encodeURIComponent(slug)}/payments`, { [FROM_DAY_PARAM]: days.from, [TO_DAY_PARAM]: days.to, [LOCATION_FILTER_PARAM]: locationId }),
    activeOrders: statusListHref(slug, ACTIVE_STATUS, null, locationId),
    newLeads: funnelHref(slug, days, "created"),
    unpaid: invoicesViewHref(slug, "open", locationId),
  };
}
