import type { Metadata } from "next";
import { OrderCountsDocument, OrdersDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { locationFilterOf } from "../list-filters";
import { listLocations } from "../list-locations";
import { isOrderView, ORDER_VIEWS, SEARCH_PARAM, statusFilterOf, VIEW_PARAM } from "./order-paths";
import { NewOrderButton } from "./new-order-button";
import { OrdersView } from "./orders-view";

export const metadata: Metadata = { title: t("orders.title") };

/**
 * Orders by view: open, to confirm, needing a visit, done or all, the last also by status; each also by location.
 * Cost: `OrderCounts` and `DashboardLocations` at the same time, then `Orders`, which needs the location (#433).
 */
export default async function OrdersPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "order.read");
  const view = isOrderView(query[VIEW_PARAM]) ? query[VIEW_PARAM] : "open";
  const search = typeof query[SEARCH_PARAM] === "string" && query[SEARCH_PARAM].trim() ? query[SEARCH_PARAM].trim() : null;
  // A status and a period of completion apply in the view "All" only, the one a bar of the dashboard opens.
  const { status, completedIn } = view === "all" ? statusFilterOf(query) : { status: null, completedIn: null };
  // The location applies in every view, as the dashboard passes it (#433).
  const asked = runOperation(context, OrderCountsDocument, {});
  const locations = await listLocations(context);
  const locationId = locationFilterOf(query, locations);
  const filter = { ...ORDER_VIEWS[view], ...(status ? { status } : {}), ...(completedIn ? { completedIn } : {}), ...(locationId ? { locationId } : {}), search };
  const [first, counts] = await Promise.all([runOperation(context, OrdersDocument, { filter }), asked]);
  return (
    <>
      <PageHeader title={t("orders.title")} actions={<NewOrderButton />} />
      <OrdersView key={`${view}:${search ?? ""}:${status?.join() ?? ""}:${completedIn?.from ?? ""}:${locationId ?? ""}`} slug={slug} view={view} filter={filter} completedIn={completedIn} locations={locations} initial={first.orders} counts={{ toConfirm: counts.toConfirm.totalCount ?? 0, needsVisit: counts.needsVisit.totalCount ?? 0 }} zone={counts.tenant.timeZone} />
    </>
  );
}
