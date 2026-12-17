"use client";

import { Plus, Wrench } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { ServicesDocument, type ServicesQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { useCan } from "@/ui/data/shell";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, useUrlFilters } from "@/ui/filter-bar";
import { formatDuration, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { BackToStart } from "../back-to-start";
import { FROM_PARAM } from "../start-paths";
import { ARCHIVED_PARAM, NEW_SERVICE } from "./service-paths";

type Service = ServicesQuery["catalogItems"]["nodes"][number];

const FILTERS = [searchFilter("search", t("services.searchLabel"), t("services.searchPlaceholder"))];

const columns: Column<Service>[] = [
  {
    key: "name",
    header: t("services.columnName"),
    primary: true,
    cell: (service) => (
      <span className="inline-flex items-center gap-2">
        {service.name}
        {service.archivedAt && <StatusBadge machine="catalog" state="ARCHIVED" label={t("common.archived")} />}
      </span>
    ),
  },
  { key: "duration", header: t("services.columnDuration"), cell: (service) => (service.durationMinutes ? formatDuration(service.durationMinutes) : "—") },
  { key: "unit", header: t("services.columnUnit"), cell: (service) => service.unit },
  { key: "price", header: t("services.columnPrice"), numeric: true, cell: (service) => (service.basePrice ? formatMoney(service.basePrice.amount, service.basePrice.currency) : "—") },
];

/** List and search of services. A service opens on its own page. */
export function ServicesView({ initial, search }: { initial: ServicesQuery["catalogItems"]; search: string | null }) {
  const { slug } = useParams<{ slug: string }>();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const canManage = useCan("catalog.manage");
  const filters = useUrlFilters(FILTERS);
  const variables = useMemo(() => ({ search }), [search]);
  const pick = useCallback((result: ServicesQuery) => result.catalogItems, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(ServicesDocument, initial, variables, pick);
  const showArchived = params.get(ARCHIVED_PARAM) === "1";
  const rows = showArchived ? nodes : nodes.filter((service) => !service.archivedAt);

  // The way back to the start page goes along to the service and back.
  const from = params.get(FROM_PARAM);
  const hrefOf = (id: string) => `/t/${encodeURIComponent(slug)}/services/${id}${from ? `?${FROM_PARAM}=${from}` : ""}`;
  const toggleArchived = () => {
    const next = new URLSearchParams(params.toString());
    if (showArchived) next.delete(ARCHIVED_PARAM);
    else next.set(ARCHIVED_PARAM, "1");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  };
  const addButton = canManage ? (
    <Link href={hrefOf(NEW_SERVICE)} className="inline-flex min-h-control items-center gap-2 rounded-control bg-brand px-4 font-medium text-on-brand hover:bg-brand-hover">
      <Plus aria-hidden size={16} />
      {t("services.add")}
    </Link>
  ) : null;

  return (
    <>
      <BackToStart />
      <PageHeader title={t("services.title")} actions={addButton} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <FilterBar state={filters} />
        <label className="mb-4 inline-flex min-h-control items-center gap-2 text-base text-text">
          <input type="checkbox" className="size-5 accent-brand" checked={showArchived} onChange={toggleArchived} />
          {t("services.showArchived")}
        </label>
      </div>
      <DataTable
        caption={t("services.title")}
        columns={columns}
        rows={rows}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={filters.pending}
        onOpen={canManage ? (row) => router.push(hrefOf(row.id)) : undefined}
        filtersActive={filters.activeCount > 0}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<Wrench size={32} />} title={t("services.empty")} description={t("services.emptyHint")} action={addButton} />}
        noResults={
          <EmptyState
            title={t("services.noResults")}
            description={t("common.activeFilters", { count: filters.activeCount })}
            action={<Button onClick={filters.clear}>{t("common.clearFilters")}</Button>}
          />
        }
      />
    </>
  );
}
