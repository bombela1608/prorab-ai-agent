"use client";

import { CalendarDays } from "lucide-react";
import type { TodayQuery } from "@/generated/graphql/staff";
import { DataTable, type Column } from "@/ui/data-table";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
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

/** Today's visits of the company, in the time zone of the company. `total` counts also those not loaded. */
export function TodayVisits({ visits, total, date, zone, caption }: { visits: Visit[]; total: number; date: string; zone: string; caption: string }) {
  return (
    <>
      <DataTable
        caption={caption}
        columns={columns(date, zone)}
        rows={visits}
        framed={false}
        empty={<EmptyState icon={<CalendarDays size={32} />} title={t("start.noVisits")} description={t("start.noVisitsHint")} />}
      />
      {total > visits.length && <p className="px-4 py-2 text-sm text-text-muted">{t("start.moreVisits", { shown: visits.length, total })}</p>}
    </>
  );
}
