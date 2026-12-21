"use client";

import { CalendarDays } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { TodayQuery } from "@/generated/graphql/staff";
import { cn } from "@/ui/cn";
import { DataTable, type Column } from "@/ui/data-table";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { CrewLanes } from "./dashboard-crew";
import { visitTime } from "./today-model";

type Visit = TodayQuery["appointments"]["nodes"][number];

function columns(date: string, zone: string): Column<Visit>[] {
  return [
    { key: "time", header: t("start.columnTime"), cell: (visit) => visitTime(visit, date, zone), primary: true },
    { key: "customer", header: t("start.columnCustomer"), cell: (visit) => visit.order?.customer.displayName ?? t("start.nobody") },
    {
      key: "service",
      header: t("start.columnService"),
      cell: (visit) => visit.order?.lines.map((line) => line.catalogItem?.name ?? line.description).join(", ") || t("start.nobody"),
    },
    { key: "employee", header: t("start.columnEmployee"), cell: (visit) => visit.assignees.map((employee) => employee.fullName).join(", ") || t("start.nobody") },
    { key: "status", header: t("start.columnStatus"), cell: (visit) => <StatusBadge machine="appointment" state={visit.status} /> },
  ];
}

type View = "list" | "crew";

/** The width from which the block starts By crew, as `lg` of the UI system (PILOT-F7.D14). */
const WIDE_QUERY = "(min-width: 1024px)";

/** Whether the screen is wide, or null on the server, where it is not known. */
function useWide(): boolean | null {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(WIDE_QUERY);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(WIDE_QUERY).matches,
    () => null,
  );
}

/**
 * Today's visits of the company, in the time zone of the company, as a list or By crew (PILOT-F7.D14). The list is the
 * table of the same visits. List is the default on a phone and By crew at 1280 px; until the browser knows the width,
 * CSS shows the default of each width. `total` counts also those not loaded.
 */
export function TodayVisits({ visits, total, date, zone, caption, slug }: { visits: Visit[]; total: number; date: string; zone: string; caption: string; slug: string }) {
  const [chosen, setChosen] = useState<View | null>(null);
  const wide = useWide();
  const view: View | null = chosen ?? (wide === null ? null : wide ? "crew" : "list");
  const shows = (which: View) => (view === null ? (which === "list" ? "lg:hidden" : "hidden lg:block") : view === which ? "" : "hidden");
  const option = (which: View) => (
    <button
      type="button"
      aria-pressed={view === null ? undefined : view === which}
      onClick={() => setChosen(which)}
      className={cn(
        "min-h-control-touch rounded-control px-3 text-sm font-medium lg:min-h-control",
        view === which ? "bg-surface text-text shadow-card" : "text-text-muted hover:text-text",
        view === null && (which === "list" ? "bg-surface text-text lg:bg-transparent lg:text-text-muted lg:shadow-none" : "lg:bg-surface lg:text-text lg:shadow-card"),
      )}
    >
      {t(`start.crew.${which}`)}
    </button>
  );
  return (
    <>
      {visits.length > 0 && (
        <div role="group" aria-label={t("start.crew.view")} className="mx-4 mt-3 inline-flex self-start rounded-control bg-surface-muted p-1">
          {option("list")}
          {option("crew")}
        </div>
      )}
      <div className={shows("list")}>
        <DataTable
          caption={caption}
          columns={columns(date, zone)}
          rows={visits}
          framed={false}
          empty={<EmptyState icon={<CalendarDays size={32} />} title={t("start.noVisits")} description={t("start.noVisitsHint")} />}
        />
      </div>
      {visits.length > 0 && (
        <div className={shows("crew")}>
          <CrewLanes visits={visits} date={date} zone={zone} slug={slug} />
        </div>
      )}
      {total > visits.length && <p className="px-4 py-2 text-sm text-text-muted">{t("start.moreVisits", { shown: visits.length, total })}</p>}
    </>
  );
}
