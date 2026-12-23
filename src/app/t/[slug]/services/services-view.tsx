"use client";

import { Plus, Wrench } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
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
import { ARCHIVED_PARAM, keptQuery, NEW_SERVICE } from "./service-paths";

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

/** List and search of services. A service opens on its own page. `archivedCount` is the number of archived services. */
export function ServicesView({
  initial,
  archivedCount,
  search,
  showArchived,
}: {
  initial: ServicesQuery["catalogItems"];
  archivedCount: number;
  search: string | null;
  showArchived: boolean;
}) {
  const { slug } = useParams<{ slug: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const canManage = useCan("catalog.manage");
  const filters = useUrlFilters(FILTERS);
  const variables = useMemo(() => ({ search, archived: showArchived ? null : false }), [search, showArchived]);
  const pick = useCallback((result: ServicesQuery) => result.catalogItems, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(ServicesDocument, initial, variables, pick);

  // The way back to the start page and "Show archived" go along to the service and back.
  const hrefOf = (id: string) => `/t/${encodeURIComponent(slug)}/services/${id}${keptQuery(params)}`;
  // Through the filters, so a search typed just before is kept and the list shows that it loads (#167).
  const toggleArchived = () => filters.setParam(ARCHIVED_PARAM, showArchived ? "" : "1");
  const addButton = canManage ? (
    <Link href={hrefOf(NEW_SERVICE)} className="inline-flex min-h-control-touch lg:min-h-control items-center gap-2 rounded-pill bg-brand px-4 font-semibold text-on-brand hover:bg-brand-hover">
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
        <label className="mb-4 inline-flex min-h-control-touch lg:min-h-control items-center gap-2 text-base text-text">
          <input type="checkbox" className="size-5 accent-brand" checked={showArchived} onChange={toggleArchived} />
          {t("services.showArchived")}
        </label>
      </div>
      <DataTable
        caption={t("services.title")}
        columns={columns}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={filters.pending}
        onOpen={canManage ? (row) => router.push(hrefOf(row.id)) : undefined}
        filtersActive={filters.activeCount > 0}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={
          archivedCount > 0 && !showArchived ? (
            <EmptyState
              icon={<Wrench size={32} />}
              title={t("services.allArchived")}
              description={t("services.allArchivedHint")}
              action={<Button onClick={toggleArchived}>{t("services.showArchived")}</Button>}
            />
          ) : (
            <EmptyState icon={<Wrench size={32} />} title={t("services.empty")} description={t("services.emptyHint")} action={addButton} />
          )
        }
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
