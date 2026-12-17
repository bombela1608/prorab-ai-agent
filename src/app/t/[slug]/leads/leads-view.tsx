"use client";

import { Inbox } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { LeadColumnDocument, type LeadColumnQuery, type LeadFilter } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { cn } from "@/ui/cn";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, selectFilter, useUrlFilters } from "@/ui/filter-bar";
import { formatAge } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import type { SourceChoice } from "./lead-form";
import { leadHref, leadName, leadsHref, LIST_VIEW, SEARCH_PARAM, SOURCE_PARAM, STAGE_PARAM, VIEW_PARAM, type LeadCard, type StageChoice } from "./lead-shared";
import { LeadsBoard, type ColumnPage } from "./leads-board";
import { NEW_LEAD_PARAM } from "./new-lead-button";
import { NewLeadDrawer } from "./new-lead-drawer";

/** Board or list of the leads, with the same filters: source and text. */
export function LeadsView({
  slug,
  view,
  stages,
  sources,
  currency,
  filter,
  columns,
  list,
  now,
}: {
  slug: string;
  view: "board" | "list";
  stages: StageChoice[];
  sources: SourceChoice[];
  currency: string;
  filter: LeadFilter;
  /** The first page of each column, for the board. */
  columns: Record<string, ColumnPage> | null;
  /** The first page of the list. */
  list: ColumnPage | null;
  now: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const definitions = useMemo(
    () => [
      searchFilter(SEARCH_PARAM, t("leads.searchLabel"), t("leads.searchPlaceholder")),
      selectFilter(
        SOURCE_PARAM,
        t("leads.sourceFilter"),
        t("leads.allSources"),
        sources.map((source) => ({ value: source.id, label: source.name })),
      ),
      ...(view === "list"
        ? [
            selectFilter(
              STAGE_PARAM,
              t("leads.stageFilter"),
              t("leads.allStages"),
              stages.map((stage) => ({ value: stage.id, label: stage.name })),
            ),
          ]
        : []),
    ],
    [sources, stages, view],
  );
  const filters = useUrlFilters(definitions);
  const creating = params.get(NEW_LEAD_PARAM) !== null;

  const withoutNew = () => {
    const next = new URLSearchParams(params.toString());
    next.delete(NEW_LEAD_PARAM);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  const tabHref = (target: "board" | "list") => {
    const next = new URLSearchParams();
    for (const name of [SEARCH_PARAM, SOURCE_PARAM]) if (params.get(name)) next.set(name, params.get(name)!);
    if (target === "list") next.set(VIEW_PARAM, LIST_VIEW);
    const query = next.toString();
    return query ? `${leadsHref(slug)}?${query}` : leadsHref(slug);
  };

  return (
    <>
      <nav aria-label={t("leads.views")} className="mb-4 flex gap-1 border-b border-border">
        {(["board", "list"] as const).map((target) => (
          <Link
            key={target}
            href={tabHref(target)}
            aria-current={view === target ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 font-medium", view === target ? "border-brand text-text" : "border-transparent text-text-muted hover:text-text")}
          >
            {t(target === "board" ? "leads.boardTab" : "leads.listTab")}
          </Link>
        ))}
      </nav>
      <FilterBar state={filters} />
      {view === "board" && columns ? (
        <LeadsBoard
          // The filters load new columns: the board starts again with them.
          key={JSON.stringify(filter)}
          slug={slug}
          stages={stages}
          initial={columns}
          filter={filter}
          now={now}
          creating={creating}
          onCreated={() => window.history.replaceState(null, "", withoutNew())}
          onCreateClose={() => window.history.pushState(null, "", withoutNew())}
          sources={sources}
          currency={currency}
        />
      ) : list ? (
        <LeadsList
          slug={slug}
          initial={list}
          filter={filter}
          stages={stages}
          now={now}
          filtersActive={filters.activeCount > 0}
          pending={filters.pending}
          clear={filters.clear}
          creating={creating}
          onClose={() => window.history.pushState(null, "", withoutNew())}
          openLead={(id) => router.push(leadHref(slug, id))}
          sources={sources}
          currency={currency}
        />
      ) : null}
    </>
  );
}

/** All leads in a table, newest first, such as all won or lost ones. */
function LeadsList({
  slug,
  initial,
  filter,
  stages,
  now,
  filtersActive,
  pending,
  clear,
  creating,
  onClose,
  openLead,
  sources,
  currency,
}: {
  slug: string;
  initial: ColumnPage;
  filter: LeadFilter;
  stages: StageChoice[];
  now: number;
  filtersActive: boolean;
  pending: boolean;
  clear: () => void;
  creating: boolean;
  onClose: () => void;
  openLead: (id: string) => void;
  sources: SourceChoice[];
  currency: string;
}) {
  const variables = useMemo(() => ({ filter, sort: "NEWEST_FIRST" as const }), [filter]);
  const pick = useCallback((result: LeadColumnQuery) => result.leads, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(LeadColumnDocument, initial, variables, pick);
  const stageName = (lead: LeadCard) => stages.find((stage) => stage.id === lead.stage.id)?.name ?? "";
  const columns: Column<LeadCard>[] = [
    {
      key: "name",
      header: t("leads.name"),
      primary: true,
      cell: (lead) => (
        <Link href={leadHref(slug, lead.id)} className="font-medium underline-offset-2 hover:underline">
          {leadName(lead)}
        </Link>
      ),
    },
    { key: "need", header: t("leads.need"), cell: (lead) => lead.need ?? "—" },
    {
      key: "source",
      header: t("leads.source"),
      cell: (lead) => lead.source.name,
    },
    {
      key: "stage",
      header: t("leads.stage"),
      cell: (lead) => <StatusBadge machine="lead" state={lead.status} label={stageName(lead)} />,
    },
    {
      key: "age",
      header: t("leads.created"),
      cell: (lead) => formatAge(lead.createdAt, now),
    },
  ];
  return (
    <>
      <DataTable
        caption={t("leads.title")}
        columns={columns}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={pending}
        onOpen={(lead) => openLead(lead.id)}
        filtersActive={filtersActive}
        error={
          error
            ? {
                reference: error.kind === "failed" ? error.requestId : null,
                onRetry: loadMore,
              }
            : null
        }
        empty={<EmptyState icon={<Inbox size={32} />} title={t("leads.empty")} description={t("leads.emptyHint")} />}
        noResults={<EmptyState title={t("leads.noResults")} action={<Button onClick={clear}>{t("common.clearFilters")}</Button>} />}
      />
      {creating && <NewLeadDrawer sources={sources} currency={currency} onClose={onClose} onSaved={(lead) => openLead(lead.id)} />}
    </>
  );
}
