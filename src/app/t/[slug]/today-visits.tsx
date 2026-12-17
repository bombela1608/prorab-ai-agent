"use client";

import { CalendarDays } from "lucide-react";
import type { TodayQuery } from "@/generated/graphql/staff";
import { DataTable, type Column } from "@/ui/data-table";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";

type Visit = TodayQuery["appointments"]["nodes"][number];

function columns(zone: string): Column<Visit>[] {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return [
    { key: "time", header: t("start.columnTime"), cell: (visit) => `${time.format(new Date(visit.startsAt))}–${time.format(new Date(visit.endsAt))}`, primary: true },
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

/** Today's visits of the company, in the time zone of the company. */
export function TodayVisits({ visits, zone, caption }: { visits: Visit[]; zone: string; caption: string }) {
  return (
    <DataTable
      caption={caption}
      columns={columns(zone)}
      rows={visits}
      empty={<EmptyState icon={<CalendarDays size={32} />} title={t("start.noVisits")} description={t("start.noVisitsHint")} />}
    />
  );
}
