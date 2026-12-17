import type { Metadata } from "next";
import { OrderCountsDocument, OrdersDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { isOrderView, ORDER_VIEWS, SEARCH_PARAM, VIEW_PARAM } from "./order-paths";
import { NewOrderButton } from "./new-order-button";
import { OrdersView } from "./orders-view";

export const metadata: Metadata = { title: t("orders.title") };

/** Orders by view: open, to confirm, needing a visit, done or all. Cost: `Orders` and `OrderCounts`. */
export default async function OrdersPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "order.read");
  const view = isOrderView(query[VIEW_PARAM]) ? query[VIEW_PARAM] : "open";
  const search = typeof query[SEARCH_PARAM] === "string" && query[SEARCH_PARAM].trim() ? query[SEARCH_PARAM].trim() : null;
  const filter = { ...ORDER_VIEWS[view], search };
  const [first, counts] = await Promise.all([runOperation(context, OrdersDocument, { filter }), runOperation(context, OrderCountsDocument, {})]);
  return (
    <>
      <PageHeader title={t("orders.title")} actions={<NewOrderButton />} />
      <OrdersView key={`${view}:${search ?? ""}`} slug={slug} view={view} filter={filter} initial={first.orders} counts={{ toConfirm: counts.toConfirm.totalCount ?? 0, needsVisit: counts.needsVisit.totalCount ?? 0 }} zone={counts.tenant.timeZone} />
    </>
  );
}
