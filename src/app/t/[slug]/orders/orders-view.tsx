"use client";

import { ClipboardList } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { OrdersDocument, type OrderRowFragment, type OrdersQuery, type SalesOrderFilter } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { AvatarName } from "@/ui/avatar";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, selectFilter, useUrlFilters } from "@/ui/filter-bar";
import { formatDay, formatMoment, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import { LOCATION_FILTER_PARAM } from "../list-filters";
import { locationFilters } from "../location-filter";
import { ACTIVE_STATUS, COMPLETED_FROM_PARAM, COMPLETED_TO_PARAM, ORDER_STATUSES, orderHref, ordersHref, SEARCH_PARAM, STATUS_PARAM, VIEW_PARAM, type OrderView } from "./order-paths";
import { OPEN_VISITS } from "./order-actions";

const SEARCH = searchFilter(SEARCH_PARAM, t("orders.searchLabel"), t("orders.searchPlaceholder"));
/**
 * The view "All" also chooses one status (PILOT-F7.D24), or the active ones that the dashboard counts (#433).
 */
const STATUS = selectFilter(STATUS_PARAM, t("orders.statusFilter"), t("orders.allStatuses"), [
  { value: ACTIVE_STATUS, label: t("orders.activeStatuses") },
  ...ORDER_STATUSES.map((status) => ({ value: status, label: t(`status.salesOrder.${status}` as never) })),
]);
/** The last instant before `to`, so a period that ends at midnight shows its last day. */
const LAST_MS = 1;
const VIEWS: OrderView[] = ["open", "toConfirm", "needsVisit", "done", "all"];

/** The job name. It is optional (#236), so a card on phones leaves it out when there is none (#357). */
export const JOB_COLUMN: Column<OrderRowFragment> = { key: "name", header: t("orders.job"), cell: (order) => order.name ?? "—", isEmpty: (order) => !order.name };

/** The next open visit of an order, such as "Dec 18, 10:00 · Dina Roy". */
function nextVisit(order: OrderRowFragment, zone: string): string {
  const next = order.appointments.filter((visit) => OPEN_VISITS.has(visit.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  if (!next) return t("orders.noVisit");
  return [formatMoment(next.startsAt, zone), next.assignees.map((employee) => employee.fullName).join(", ")].filter(Boolean).join(" · ");
}

export function OrdersView({ slug, view, filter, completedIn = null, locations = [], initial, counts, zone }: { slug: string; view: OrderView; filter: SalesOrderFilter; completedIn?: { from: string; to: string } | null; locations?: readonly { id: string; name: string }[]; initial: OrdersQuery["orders"]; counts: { toConfirm: number; needsVisit: number }; zone: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const definitions = useMemo(() => [SEARCH, ...(view === "all" ? [STATUS] : []), ...locationFilters(locations)], [view, locations]);
  const filters = useUrlFilters(definitions);
  const variables = useMemo(() => ({ filter }), [filter]);
  const pick = useCallback((result: OrdersQuery) => result.orders, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(OrdersDocument, initial, variables, pick);

  const columns: Column<OrderRowFragment>[] = [
    { key: "number", header: t("orders.number"), primary: true, cell: (order) => order.number },
    JOB_COLUMN,
    { key: "customer", header: t("orders.customer"), cell: (order) => <AvatarName name={order.customer.displayName} /> },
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
    const location = filters.values[LOCATION_FILTER_PARAM];
    if (location) next.set(LOCATION_FILTER_PARAM, location);
    const query = next.toString();
    return query ? `${ordersHref(slug)}?${query}` : ordersHref(slug);
  };
  const count = (target: OrderView) => (target === "toConfirm" ? counts.toConfirm : target === "needsVisit" ? counts.needsVisit : null);

  return (
    <>
      <Tabs label={t("orders.views")} value={view} items={VIEWS.map((target) => ({ key: target, label: t(`orders.view.${target}`), href: tabHref(target), count: count(target), tone: target === "toConfirm" || target === "needsVisit" ? ("warning" as const) : undefined }))} />
      {view === "toConfirm" && <p className="mb-4 text-text-muted">{t("orders.toConfirmHint")}</p>}
      {completedIn && (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 text-text-muted">
          {t("orders.completedIn", { from: formatDay(completedIn.from, zone), to: formatDay(new Date(Date.parse(completedIn.to) - LAST_MS).toISOString(), zone) })}
          <Link href={withoutCompleted(params)} className="inline-flex min-h-control-touch items-center font-medium text-brand underline lg:min-h-control">
            {t("orders.anyCompletion")}
          </Link>
        </p>
      )}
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

/** The same list without the period of completion. */
function withoutCompleted(params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  next.delete(COMPLETED_FROM_PARAM);
  next.delete(COMPLETED_TO_PARAM);
  return `?${next.toString()}`;
}
