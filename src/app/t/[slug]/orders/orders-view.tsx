"use client";

import { ClipboardList } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { OrdersDocument, type OrderRowFragment, type OrdersQuery, type SalesOrderFilter } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, useUrlFilters } from "@/ui/filter-bar";
import { formatMoment, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import { orderHref, ordersHref, SEARCH_PARAM, VIEW_PARAM, type OrderView } from "./order-paths";
import { OPEN_VISITS } from "./order-actions";

const FILTERS = [searchFilter(SEARCH_PARAM, t("orders.searchLabel"), t("orders.searchPlaceholder"))];
const VIEWS: OrderView[] = ["open", "toConfirm", "needsVisit", "done", "all"];

/** The job name. It is optional (#236), so a card on phones leaves it out when there is none (#357). */
export const JOB_COLUMN: Column<OrderRowFragment> = { key: "name", header: t("orders.job"), cell: (order) => order.name ?? "—", isEmpty: (order) => !order.name };

/** The next open visit of an order, such as "Dec 18, 10:00 · Dina Roy". */
function nextVisit(order: OrderRowFragment, zone: string): string {
  const next = order.appointments.filter((visit) => OPEN_VISITS.has(visit.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  if (!next) return t("orders.noVisit");
  return [formatMoment(next.startsAt, zone), next.assignees.map((employee) => employee.fullName).join(", ")].filter(Boolean).join(" · ");
}

export function OrdersView({ slug, view, filter, initial, counts, zone }: { slug: string; view: OrderView; filter: SalesOrderFilter; initial: OrdersQuery["orders"]; counts: { toConfirm: number; needsVisit: number }; zone: string }) {
  const router = useRouter();
  const filters = useUrlFilters(FILTERS);
  const variables = useMemo(() => ({ filter }), [filter]);
  const pick = useCallback((result: OrdersQuery) => result.orders, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(OrdersDocument, initial, variables, pick);

  const columns: Column<OrderRowFragment>[] = [
    { key: "number", header: t("orders.number"), primary: true, cell: (order) => order.number },
    JOB_COLUMN,
    { key: "customer", header: t("orders.customer"), cell: (order) => order.customer.displayName },
    view === "toConfirm"
      ? { key: "expires", header: t("orders.cancelledOn"), cell: (order) => (order.expiresAt ? formatMoment(order.expiresAt, zone) : "—") }
      : { key: "visit", header: t("orders.nextVisit"), cell: (order) => nextVisit(order, zone) },
    { key: "status", header: t("orders.status"), cell: (order) => <StatusBadge machine="salesOrder" state={order.status} /> },
    { key: "total", header: t("orders.total"), numeric: true, cell: (order) => formatMoney(order.total.amount, order.total.currency) },
    { key: "balance", header: t("orders.balance"), numeric: true, cell: (order) => formatMoney(order.balance.amount, order.balance.currency) },
  ];
  const tabHref = (target: OrderView) => {
    const next = new URLSearchParams();
    if (target !== "open") next.set(VIEW_PARAM, target);
    const search = filters.values[SEARCH_PARAM];
    if (search) next.set(SEARCH_PARAM, search);
    const query = next.toString();
    return query ? `${ordersHref(slug)}?${query}` : ordersHref(slug);
  };
  const count = (target: OrderView) => (target === "toConfirm" ? counts.toConfirm : target === "needsVisit" ? counts.needsVisit : null);

  return (
    <>
      <Tabs label={t("orders.views")} value={view} items={VIEWS.map((target) => ({ key: target, label: t(`orders.view.${target}`), href: tabHref(target), count: count(target) }))} />
      {view === "toConfirm" && <p className="mb-4 text-text-muted">{t("orders.toConfirmHint")}</p>}
      <FilterBar state={filters} />
      <DataTable
        caption={t(`orders.view.${view}`)}
        columns={columns}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={filters.pending}
        onOpen={(order) => router.push(orderHref(slug, order.id))}
        filtersActive={filters.activeCount > 0}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<ClipboardList size={32} />} title={t("orders.empty")} description={t(`orders.emptyHint.${view}`)} />}
        noResults={<EmptyState title={t("orders.noResults")} action={<Button onClick={filters.clear}>{t("common.clearFilters")}</Button>} />}
      />
    </>
  );
}
