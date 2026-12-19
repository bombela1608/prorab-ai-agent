"use client";

import { CalendarOff } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useClient } from "urql";
import {
  TimeOffDeleteDocument,
  TimeOffVisitsDocument,
} from "@/generated/graphql/staff";
import { dateInZone } from "@/platform/time/zones";
import { Button } from "@/ui/button";
import { dayLabel } from "@/ui/calendar";
import { Callout } from "@/ui/callout";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { DataTable, type Column } from "@/ui/data-table";
import { newKey, useRunChange } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, selectFilter, useUrlFilters } from "@/ui/filter-bar";
import { formatMoment } from "@/ui/format";
import { hasMessage, t, type MessageKey } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { calendarHref } from "../../calendar/calendar-paths";
import { failureText } from "../../orders/slot-picker";
import { AddTimeOffButton, ENTRY_PARAM } from "./add-time-off-button";
import { TimeOffDrawer } from "./time-off-drawer";
import {
  EMPLOYEE_PARAM,
  PAST,
  shownSpan,
  WHEN_PARAM,
  type TimeOffRow,
} from "./time-off-model";

const kindText = (kind: string) =>
  hasMessage(`timeOff.kind.${kind}`)
    ? t(`timeOff.kind.${kind}` as MessageKey)
    : kind;

/** The visits of an employee in saved time off, which stay and need a new time or employee. See MVP-B7. */
interface Inside {
  name: string;
  visits: { id: string; startsAt: string }[];
  /** The check of the visits failed: the page cannot say that there are none. */
  unknown?: boolean;
}

export function TimeOffView({
  slug,
  rows: loaded,
  zone,
  today,
  employees,
  filtered,
}: {
  slug: string;
  rows: TimeOffRow[];
  zone: string;
  today: string;
  employees: { id: string; fullName: string }[];
  filtered: boolean;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const client = useClient();
  const run = useRunChange();
  const toast = useToast();
  const filters = useUrlFilters([
    selectFilter(
      EMPLOYEE_PARAM,
      t("timeOff.employeeFilter"),
      t("timeOff.allEmployees"),
      employees.map((employee) => ({
        value: employee.id,
        label: employee.fullName,
      })),
    ),
    selectFilter(WHEN_PARAM, t("timeOff.whenFilter"), t("timeOff.fromToday"), [
      { value: PAST, label: t("timeOff.past") },
    ]),
  ]);
  const [inside, setInside] = useState<Inside | null>(null);
  // Saved and deleted entries show at once; null is a deleted one. The next load of the page puts them in order.
  const [changed, setChanged] = useState<Map<string, TimeOffRow | null>>(
    () => new Map(),
  );
  const rows = useMemo(() => {
    const kept = loaded
      .filter((row) => changed.get(row.id) !== null)
      .map((row) => changed.get(row.id) ?? row);
    const added = [...changed.values()].filter(
      (row): row is TimeOffRow =>
        row !== null && !loaded.some((entry) => entry.id === row.id),
    );
    return [...added, ...kept];
  }, [loaded, changed]);
  const [deleting, setDeleting] = useState<TimeOffRow | null>(null);
  const [pending, setPending] = useState(false);

  const selected = params.get(ENTRY_PARAM);
  const editing =
    selected && selected !== "new"
      ? (rows.find((row) => row.id === selected) ?? null)
      : null;
  const drawerOpen = selected === "new" || editing !== null;
  const openUrl = (value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(ENTRY_PARAM, value);
    else next.delete(ENTRY_PARAM);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  const saved = async (entry: TimeOffRow) => {
    window.history.replaceState(null, "", openUrl(null));
    toast({
      tone: "success",
      message: t("timeOff.saved", { name: entry.employee.fullName }),
    });
    setChanged((current) => new Map(current).set(entry.id, entry));
    const result = await client
      .query(
        TimeOffVisitsDocument,
        {
          period: { from: entry.startsAt, to: entry.endsAt },
          employeeIds: [entry.employee.id],
        },
        { requestPolicy: "network-only" },
      )
      .toPromise();
    if (result.error || !result.data)
      setInside({ name: entry.employee.fullName, visits: [], unknown: true });
    else
      setInside({
        name: entry.employee.fullName,
        visits: result.data.appointments.nodes,
      });
  };

  const remove = async () => {
    if (!deleting) return;
    setPending(true);
    const outcome = await run(
      TimeOffDeleteDocument,
      { id: deleting.id },
      "timeOffDelete",
      newKey(),
    );
    setPending(false);
    setDeleting(null);
    if (outcome.kind === "ok") {
      toast({ tone: "success", message: t("timeOff.deleted") });
      setChanged((current) => new Map(current).set(deleting.id, null));
    } else {
      toast({ tone: "danger", message: failureText(outcome) });
    }
  };

  const columns: Column<TimeOffRow>[] = [
    {
      key: "employee",
      header: t("timeOff.columnEmployee"),
      primary: true,
      cell: (row) => row.employee.fullName,
    },
    {
      key: "kind",
      header: t("timeOff.columnKind"),
      cell: (row) => kindText(row.kind),
    },
    {
      key: "from",
      header: t("timeOff.columnFrom"),
      cell: (row) => shownSpan(row, zone).from,
    },
    {
      key: "to",
      header: t("timeOff.columnTo"),
      cell: (row) => shownSpan(row, zone).to,
    },
    {
      key: "actions",
      header: t("timeOff.columnActions"),
      cell: (row) => (
        <span className="flex gap-2">
          <Button
            tone="quiet"
            aria-label={t("timeOff.editLabel", { name: row.employee.fullName })}
            onClick={(event) => (
              event.stopPropagation(),
              window.history.pushState(null, "", openUrl(row.id))
            )}
          >
            {t("timeOff.edit")}
          </Button>
          <Button
            tone="quiet"
            aria-label={t("timeOff.deleteLabel", {
              name: row.employee.fullName,
            })}
            onClick={(event) => (event.stopPropagation(), setDeleting(row))}
          >
            {t("timeOff.delete")}
          </Button>
        </span>
      ),
    },
  ];

  const times =
    inside?.visits
      .map((visit) => formatMoment(visit.startsAt, zone))
      .join(", ") ?? "";
  return (
    <>
      {inside && (
        <Callout
          tone={
            inside.unknown || inside.visits.length > 0 ? "warning" : "success"
          }
          className="mb-4"
          live
        >
          <p>
            {inside.unknown
              ? t("timeOff.visitsUnknown", { name: inside.name })
              : inside.visits.length === 0
                ? t("timeOff.noVisitsInside", { name: inside.name })
                : inside.visits.length === 1
                  ? t("timeOff.visitInside", { name: inside.name, times })
                  : t("timeOff.visitsInside", {
                      name: inside.name,
                      count: inside.visits.length,
                      times,
                    })}
          </p>
          {inside.visits.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {[
                ...new Set(
                  inside.visits.map((visit) =>
                    dateInZone(new Date(visit.startsAt), zone),
                  ),
                ),
              ].map((day) => (
                <li key={day}>
                  <Link
                    href={calendarHref(
                      slug,
                      {
                        day,
                        view: "day",
                        search: inside.name,
                        page: 1,
                        location: null,
                      },
                      today,
                    )}
                    className="font-medium text-brand underline"
                  >
                    {t("timeOff.openCalendar", { day: dayLabel(day) })}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Callout>
      )}
      <FilterBar state={filters} />
      <DataTable
        caption={t("timeOff.title")}
        columns={columns}
        rows={rows}
        loading={filters.pending}
        onOpen={(row) => window.history.pushState(null, "", openUrl(row.id))}
        filtersActive={filtered}
        empty={
          <EmptyState
            icon={<CalendarOff size={32} />}
            title={t("timeOff.empty")}
            description={t("timeOff.emptyHint")}
            action={<AddTimeOffButton />}
          />
        }
        noResults={
          <EmptyState
            title={t("timeOff.noResults")}
            description={t("common.activeFilters", {
              count: filters.activeCount,
            })}
            action={
              <Button onClick={filters.clear}>
                {t("common.clearFilters")}
              </Button>
            }
          />
        }
      />
      {drawerOpen && (
        <TimeOffDrawer
          key={selected}
          entry={editing}
          zone={zone}
          today={today}
          employees={employees}
          employeeId={filters.values[EMPLOYEE_PARAM] ?? ""}
          listHref={openUrl(null)}
          onClose={() => window.history.pushState(null, "", openUrl(null))}
          onSaved={(entry) => void saved(entry)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t("timeOff.deleteTitle")}
          consequence={t("timeOff.deleteConsequence", {
            name: deleting.employee.fullName,
            ...shownSpan(deleting, zone),
          })}
          confirmLabel={t("timeOff.delete")}
          onConfirm={() => void remove()}
          destructive
          pending={pending}
        />
      )}
    </>
  );
}
