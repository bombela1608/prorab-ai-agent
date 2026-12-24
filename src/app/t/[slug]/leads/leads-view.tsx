"use client";

import { Inbox } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { LeadColumnDocument, type LeadColumnQuery, type LeadFilter } from "@/generated/graphql/staff";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, selectFilter, useUrlFilters } from "@/ui/filter-bar";
import { formatAge } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import type { SourceChoice } from "./lead-form";
import { leadHref, leadName, leadsHref, LIST_VIEW, SEARCH_PARAM, SOURCE_PARAM, STAGE_PARAM, VIEW_PARAM, type LeadCard, type StageChoice } from "./lead-shared";
import { LeadsBoard, type ColumnPage } from "./leads-board";
import { NEW_LEAD_FILL, NEW_LEAD_PARAM } from "./new-lead-button";
import { NewLeadDrawer, type LeadFill } from "./new-lead-drawer";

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
  // The values as one key, so the fill changes only when they do. JSON, because a value may hold any character.
  const fillQuery = JSON.stringify(Object.values(NEW_LEAD_FILL).map((name) => params.get(name) || null));
  const fill = useMemo(() => {
    const [contactName, contactPhone, contactEmail, need, sourceKind, customerId, conversationId] = JSON.parse(fillQuery) as (string | null)[];
    return { contactName, contactPhone, contactEmail, need, sourceKind, customerId, conversationId };
  }, [fillQuery]);

  const withoutNew = () => {
    const next = new URLSearchParams(params.toString());
    next.delete(NEW_LEAD_PARAM);
    for (const name of Object.values(NEW_LEAD_FILL)) next.delete(name);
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
      <Tabs
        label={t("leads.views")}
        value={view}
        items={[
          { key: "board", label: t("leads.boardTab"), href: tabHref("board") },
          { key: "list", label: t("leads.listTab"), href: tabHref("list") },
        ]}
      />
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
          fill={fill}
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
          fill={fill}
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
  fill,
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
  fill?: LeadFill;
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
        <span className="inline-flex items-center gap-2">
          <Avatar name={leadName(lead)} className="size-7 text-xs" />
          <Link href={leadHref(slug, lead.id)} className="font-medium underline-offset-2 hover:underline">
            {leadName(lead)}
          </Link>
        </span>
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
      {creating && (
        <NewLeadDrawer
          sources={sources}
          currency={currency}
          fill={fill}
          onClose={onClose}
          onSaved={(lead) => openLead(lead.id)}
        />
      )}
    </>
  );
}
