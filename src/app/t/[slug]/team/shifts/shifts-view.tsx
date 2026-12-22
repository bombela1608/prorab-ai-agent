"use client";

import { ChevronLeft, ChevronRight, Copy, Plus, Users } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ShiftSaveDocument } from "@/generated/graphql/staff";
import { dateInZone } from "@/platform/time/zones";
import { Button } from "@/ui/button";
import { dayLabel } from "@/ui/calendar";
import { addDays, weekDates } from "@/ui/calendar-layout";
import { Callout } from "@/ui/callout";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { newKey, useRunChange } from "@/ui/data/client";
import { useReadOnly } from "@/ui/data/shell";
import { EmptyState } from "@/ui/empty-state";
import { hasMessage, t, type MessageKey } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { Timeline, type TimelineColumn } from "@/ui/timeline";
import { useToast } from "@/ui/toast";
import { failureText } from "../../orders/slot-picker";
import { ShiftDrawer, type DrawerTarget } from "./shift-drawer";
import { copyPlan, namesText, shiftsHref, shiftText, suggestedTimes, weekRows, type CopyItem, type ShiftRow, type TimeOffEntry, type WeekRow } from "./shifts-model";

const kindText = (kind: string) => (hasMessage(`timeOff.kind.${kind}`) ? t(`timeOff.kind.${kind}` as MessageKey) : kind);

/** What the last change of several shifts did: copying a week, or saving a shift on more days. */
export interface Report {
  title: string;
  lines: string[];
  /** True when something was refused or skipped. */
  warning: boolean;
}

export function ShiftsView({
  slug,
  monday,
  today,
  zone,
  locations,
  locationId,
  askedLocation,
  employees,
  shifts: loaded,
  timeOff,
  canManage,
}: {
  slug: string;
  monday: string;
  today: string;
  zone: string;
  locations: { id: string; name: string }[];
  /** The location shown; new shifts go to it. */
  locationId: string | null;
  /** The location of the address, kept in the links. */
  askedLocation: string | null;
  employees: { id: string; fullName: string }[];
  /** The shifts of this week and of the last. */
  shifts: ShiftRow[];
  timeOff: TimeOffEntry[];
  canManage: boolean;
}) {
  const run = useRunChange();
  const toast = useToast();
  const readOnly = useReadOnly();
  const disabledReason = readOnly ? t("errors.readOnly") : undefined;
  const [shifts, setShifts] = useState(loaded);
  const [target, setTarget] = useState<DrawerTarget | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [copying, setCopying] = useState(false);
  const [pending, setPending] = useState(false);

  const days = weekDates(monday);
  const thisWeek = useMemo(() => shifts.filter((shift) => days.includes(dateInZone(new Date(shift.startsAt), zone))), [shifts, days, zone]);
  const lastWeek = useMemo(() => shifts.filter((shift) => dateInZone(new Date(shift.startsAt), zone) < monday), [shifts, monday, zone]);
  const rows = useMemo(() => weekRows(employees, thisWeek, timeOff, monday, zone), [employees, thisWeek, timeOff, monday, zone]);
  const plan = useMemo(() => copyPlan(lastWeek, thisWeek, timeOff, zone), [lastWeek, thisWeek, timeOff, zone]);
  const unplanned = rows.filter((row) => !row.planned);
  const columns: TimelineColumn[] = days.map((day) => ({ key: day, label: dayLabel(day) }));
  const href = (week: string | null) => shiftsHref(slug, { week, location: askedLocation });
  const firstDay = today >= monday && today <= days[6] ? today : monday;

  const put = (saved: ShiftRow[], removed: string[] = []) =>
    setShifts((current) => [...current.filter((shift) => !removed.includes(shift.id) && !saved.some((entry) => entry.id === shift.id)), ...saved]);
  const item = (entry: { employee: { fullName: string }; day: string }) => t("shifts.item", { name: entry.employee.fullName, day: dayLabel(entry.day) });

  const copy = async () => {
    setPending(true);
    const saved: ShiftRow[] = [];
    const refused: string[] = [];
    // One call per shift (F8 "Decided"): a refused one leaves the others saved, and is named.
    for (const entry of plan.copy) {
      const outcome = await run(ShiftSaveDocument, { id: null, employeeId: entry.employee.id, locationId: entry.locationId, startsAt: entry.startsAt, endsAt: entry.endsAt, version: null }, "shiftSave", newKey());
      if (outcome.kind === "ok") saved.push(outcome.value as ShiftRow);
      else refused.push(t("shifts.itemReason", { name: entry.employee.fullName, day: dayLabel(entry.day), reason: failureText(outcome) }));
    }
    put(saved);
    setPending(false);
    setCopying(false);
    const listed = (key: MessageKey, items: CopyItem[]) => (items.length > 0 ? [t(key, { items: items.map(item).join(", ") })] : []);
    setReport({
      title: t("shifts.copiedTitle"),
      lines: [
        saved.length === 1 ? t("shifts.copiedOne") : t("shifts.copied", { count: saved.length }),
        ...listed("shifts.skippedAway", plan.away),
        ...listed("shifts.skippedPlanned", plan.planned),
        ...(refused.length > 0 ? [t("shifts.notCopied", { items: refused.join(", ") })] : []),
      ],
      warning: refused.length > 0 || plan.away.length > 0 || plan.planned.length > 0,
    });
  };

  const shiftButton = (row: WeekRow, day: string, shift: ShiftRow) => {
    const time = shiftText(shift, zone);
    const text = shift.location.id === locationId || !locationId ? time : t("shifts.otherLocation", { time, location: shift.location.name });
    const look = "inline-flex min-h-control items-center rounded-control bg-brand-soft px-2 text-sm font-medium text-text";
    if (!canManage) return <span className={look}>{text}</span>;
    return (
      <button
        type="button"
        className={`${look} hover:underline`}
        aria-label={t("shifts.editLabel", { name: row.employee.fullName, day: dayLabel(day), time: text })}
        onClick={() => setTarget({ shift, employeeId: shift.employee.id, day })}
      >
        {text}
      </button>
    );
  };

  const addButton = (row: WeekRow, day: string, label: string) => (
    <Button
      tone="quiet"
      aria-label={label}
      title={label}
      disabledReason={disabledReason}
      icon={<Plus aria-hidden size={16} />}
      onClick={() => setTarget({ shift: null, employeeId: row.employee.id, day, times: suggestedTimes(row, zone) })}
    />
  );

  return (
    <>
      <PageHeader
        title={t("shifts.title")}
        actions={
          canManage && (
            <>
              <Button
                icon={<Copy aria-hidden size={16} />}
                disabledReason={disabledReason ?? (plan.copy.length === 0 ? t("shifts.copyNothing") : undefined)}
                onClick={() => setCopying(true)}
              >
                {t("shifts.copy")}
              </Button>
              <Button tone="primary" icon={<Plus aria-hidden size={16} />} disabledReason={disabledReason} onClick={() => setTarget({ shift: null, employeeId: "", day: firstDay })}>
                {t("shifts.add")}
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href={href(addDays(monday, -7))} aria-label={t("shifts.previousWeek")} className="inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-2">
          <ChevronLeft aria-hidden size={18} />
        </Link>
        <Link href={href(null)} className="inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-3 font-medium">
          {t("shifts.thisWeek")}
        </Link>
        <Link href={href(addDays(monday, 7))} aria-label={t("shifts.nextWeek")} className="inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-2">
          <ChevronRight aria-hidden size={18} />
        </Link>
        <h2 className="text-lg font-semibold">{t("shifts.week", { from: dayLabel(days[0]), to: dayLabel(days[6]) })}</h2>
        {locations.length > 1 && (
          <nav aria-label={t("shifts.location")} className="flex flex-wrap gap-1">
            {locations.map((location) => (
              <Link
                key={location.id}
                href={shiftsHref(slug, { week: monday, location: location.id })}
                aria-current={location.id === locationId ? "page" : undefined}
                className="rounded-control px-2 py-1 aria-[current=page]:bg-brand-soft aria-[current=page]:font-semibold"
              >
                {location.name}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {report && (
        <Callout tone={report.warning ? "warning" : "success"} title={report.title} className="mb-4" live>
          <ul className="space-y-1">
            {report.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Callout>
      )}
      {unplanned.length > 0 && employees.length > 0 && (
        <Callout tone="info" className="mb-4">
          {t(unplanned.length === 1 ? "shifts.noShift" : "shifts.noShifts", {
            names: namesText(
              unplanned.map((row) => row.employee.fullName),
              (names, count) => t("shifts.andMore", { names, count }),
            ),
          })}
        </Callout>
      )}
      {employees.length === 0 ? (
        <EmptyState icon={<Users size={32} />} title={t("shifts.empty")} description={t("shifts.emptyHint")} />
      ) : (
        <Timeline
          caption={t("shifts.caption", { from: dayLabel(days[0]), to: dayLabel(days[6]) })}
          rowHeader={t("shifts.employee")}
          columns={columns}
          rows={rows.map((row) => ({
            ...row,
            id: row.employee.id,
            label: row.employee.fullName,
            span:
              row.planned || row.cells.some((cell) => cell.timeOff) ? undefined : (
                <span className="flex items-center gap-2">
                  <span className="text-text-muted">{t("shifts.openingHours")}</span>
                  {canManage && addButton(row, firstDay, t("shifts.addForWeek", { name: row.employee.fullName }))}
                </span>
              ),
          }))}
          cell={(row, column) => {
            const cell = row.cells.find((entry) => entry.day === column.key)!;
            return (
              <span className="flex flex-wrap items-center gap-1">
                {cell.timeOff && <span className="inline-flex min-h-control items-center rounded-control bg-surface-muted px-2 text-sm text-text">{kindText(cell.timeOff.kind)}</span>}
                {cell.shifts.map((shift) => (
                  <span key={shift.id}>{shiftButton(row, cell.day, shift)}</span>
                ))}
                {!cell.timeOff && cell.shifts.length === 0 && <span className="text-sm text-text-muted">{t("shifts.free")}</span>}
                {canManage && addButton(row, cell.day, t("shifts.addFor", { name: row.employee.fullName, day: dayLabel(cell.day) }))}
              </span>
            );
          }}
        />
      )}
      {target && (
        <ShiftDrawer
          target={target}
          zone={zone}
          days={days}
          employees={employees}
          locations={locations}
          locationId={locationId}
          readOnlyReason={disabledReason}
          onClose={() => setTarget(null)}
          onDone={(change) => {
            setTarget(null);
            put(change.saved, change.removed);
            if (change.report) setReport(change.report);
            if (change.toast) toast({ tone: "success", message: change.toast });
          }}
        />
      )}
      {copying && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setCopying(false)}
          title={t("shifts.copyTitle")}
          consequence={[
            plan.copy.length === 1 ? t("shifts.copyOne") : t("shifts.copyConsequence", { count: plan.copy.length }),
            plan.away.length + plan.planned.length > 0 ? t("shifts.copySkipped", { count: plan.away.length + plan.planned.length }) : "",
          ]
            .filter(Boolean)
            .join(" ")}
          confirmLabel={t("shifts.copy")}
          onConfirm={() => void copy()}
          pending={pending}
        />
      )}
    </>
  );
}
