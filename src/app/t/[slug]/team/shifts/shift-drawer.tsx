"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { ShiftDeleteDocument, ShiftSaveDocument } from "@/generated/graphql/staff";
import { dateInZone } from "@/platform/time/zones";
import { Button } from "@/ui/button";
import { dayLabel } from "@/ui/calendar";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { newKey, useRunChange } from "@/ui/data/client";
import { Drawer } from "@/ui/drawer";
import { ChecksField, SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { failureText } from "../../orders/slot-picker";
import { clockOf, DEFAULT_SHIFT, shiftText, spanOn, type ShiftRow } from "./shifts-model";
import type { Report } from "./shifts-view";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{2}:\d{2}$/;

/** What the drawer opens on: a shift to change, or the employee, day and times of a new one. */
export interface DrawerTarget {
  shift: ShiftRow | null;
  /** Empty when the person chooses the employee. */
  employeeId: string;
  day: string;
  times?: { from: string; to: string };
}

interface Values {
  employeeId: string;
  locationId: string;
  day: string;
  from: string;
  to: string;
  alsoOn: string[];
}

export interface DrawerChange {
  saved: ShiftRow[];
  removed: string[];
  toast?: string;
  report?: Report;
}

/** The other days of the week for the same hours; the day of the form itself is left out. */
function AlsoOn({ days }: { days: string[] }) {
  const day = useWatch({ name: "day" }) as string;
  return (
    <ChecksField
      name="alsoOn"
      label={t("shifts.alsoOn")}
      hint={t("shifts.alsoOnHint")}
      options={days.filter((entry) => entry !== day).map((entry) => ({ value: entry, label: dayLabel(entry) }))}
    />
  );
}

/** Adds a shift, on more days of the week if chosen, or changes or deletes one. */
export function ShiftDrawer({
  target,
  zone,
  days,
  employees,
  locations,
  locationId,
  readOnlyReason,
  onClose,
  onDone,
}: {
  target: DrawerTarget;
  zone: string;
  /** The days of the week shown. */
  days: string[];
  employees: { id: string; fullName: string }[];
  locations: { id: string; name: string }[];
  /** The location shown, where a new shift goes. */
  locationId: string | null;
  readOnlyReason?: string;
  onClose: () => void;
  onDone: (change: DrawerChange) => void;
}) {
  const run = useRunChange();
  const toast = useToast();
  const [dirty, setDirty] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  const sent = useRef<Values | null>(null);
  const shift = target.shift;

  const schema = useMemo(
    () =>
      z
        .object({
          employeeId: z.string().min(1, t("errors.required")),
          locationId: z.string().min(1, t("errors.required")),
          day: z.string().regex(ISO_DATE, t("errors.required")),
          from: z.string().regex(CLOCK, t("errors.required")),
          to: z.string().regex(CLOCK, t("errors.required")),
          alsoOn: z.array(z.string()),
        })
        .superRefine((values, context) => {
          if (ISO_DATE.test(values.day) && CLOCK.test(values.from) && CLOCK.test(values.to) && !spanOn(values.day, values.from, values.to, zone)) {
            context.addIssue({ code: "custom", path: ["from"], message: t("shifts.noSuchTime") });
          }
        }),
    [zone],
  );
  const valuesOf = useCallback(
    (current: ShiftRow): Values => ({
      employeeId: current.employee.id,
      locationId: current.location.id,
      day: dateInZone(new Date(current.startsAt), zone),
      from: clockOf(current.startsAt, zone),
      to: clockOf(current.endsAt, zone),
      alsoOn: [],
    }),
    [zone],
  );
  const defaults = useMemo<Values>(
    () =>
      shift
        ? valuesOf(shift)
        : {
            employeeId: target.employeeId,
            locationId: locationId ?? locations[0]?.id ?? "",
            day: target.day,
            from: target.times?.from ?? DEFAULT_SHIFT.from,
            to: target.times?.to ?? DEFAULT_SHIFT.to,
            alsoOn: [],
          },
    [shift, target, locationId, locations, valuesOf],
  );

  const save = (values: Values, day: string, key: string, version: number | null | undefined) => {
    const span = spanOn(day, values.from, values.to, zone)!;
    return run(
      ShiftSaveDocument,
      { id: day === values.day ? (shift?.id ?? null) : null, employeeId: values.employeeId, locationId: values.locationId, startsAt: span.startsAt, endsAt: span.endsAt, version: day === values.day && shift ? version : null },
      "shiftSave",
      key,
    );
  };
  const submit = useCallback(
    (values: Values, attempt: Attempt) => {
      sent.current = values;
      return save(values, values.day, attempt.key, attempt.version);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save reads only props that the memo lists.
    [run, shift, zone],
  );

  // The first day is saved by the form, with its checks and answers; the other days follow one by one, and a refused
  // one is named while the others stay.
  const saved = async (record: ShiftRow) => {
    const values = sent.current!;
    const others = shift ? [] : values.alsoOn.filter((day) => day !== values.day && days.includes(day)).sort();
    const done: ShiftRow[] = [record];
    const refused: string[] = [];
    for (const day of others) {
      const outcome = await save(values, day, newKey(), null);
      if (outcome.kind === "ok") done.push(outcome.value as ShiftRow);
      else refused.push(t("shifts.refused", { day: dayLabel(day), reason: failureText(outcome) }));
    }
    const name = record.employee.fullName;
    onDone({
      saved: done,
      removed: [],
      toast: done.length === 1 ? t("shifts.saved", { name }) : t("shifts.savedDays", { name, count: done.length }),
      report: refused.length > 0 ? { title: t("shifts.refusedTitle"), lines: refused, warning: true } : undefined,
    });
  };

  const remove = async () => {
    if (!shift) return;
    setPending(true);
    const outcome = await run(ShiftDeleteDocument, { id: shift.id }, "shiftDelete", newKey());
    setPending(false);
    setDeleting(false);
    if (outcome.kind === "ok") onDone({ saved: [], removed: [shift.id], toast: t("shifts.deleted") });
    else toast({ tone: "danger", message: failureText(outcome) });
  };

  const employeeOptions = employees.map((employee) => ({ value: employee.id, label: employee.fullName }));
  if (shift && !employeeOptions.some((option) => option.value === shift.employee.id)) employeeOptions.unshift({ value: shift.employee.id, label: shift.employee.fullName });
  const locationOptions = locations.map((location) => ({ value: location.id, label: location.name }));
  if (shift && !locationOptions.some((option) => option.value === shift.location.id)) locationOptions.unshift({ value: shift.location.id, label: shift.location.name });

  return (
    <>
      <Drawer open onClose={onClose} dirty={dirty} title={shift ? t("shifts.editTitle", { name: shift.employee.fullName }) : t("shifts.addTitle")}>
        <Form
          id={`shift-${shift?.id ?? "new"}`}
          schema={schema}
          defaultValues={defaults}
          version={shift?.version}
          submit={submit}
          toValues={(current) => valuesOf(current as ShiftRow)}
          onDirtyChange={setDirty}
          onSaved={(record) => void saved(record as ShiftRow)}
          secondaryActions={
            <>
              <Button onClick={onClose}>{t("common.cancel")}</Button>
              {shift && (
                <Button tone="danger" disabledReason={readOnlyReason} onClick={() => setDeleting(true)}>
                  {t("shifts.delete")}
                </Button>
              )}
            </>
          }
        >
          <SelectField name="employeeId" label={t("shifts.employee")} options={employeeOptions} emptyLabel={t("shifts.chooseEmployee")} required />
          <TextField name="day" label={t("shifts.day")} type="date" min={days[0]} max={days[6]} required />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="from" label={t("shifts.from")} type="time" required />
            <TextField name="to" label={t("shifts.to")} type="time" hint={t("shifts.toHint")} required />
          </div>
          {locationOptions.length > 1 && <SelectField name="locationId" label={t("shifts.location")} options={locationOptions} required />}
          {!shift && <AlsoOn days={days} />}
        </Form>
      </Drawer>
      {deleting && shift && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(false)}
          title={t("shifts.deleteTitle")}
          consequence={t("shifts.deleteConsequence", { name: shift.employee.fullName, day: dayLabel(dateInZone(new Date(shift.startsAt), zone)), time: shiftText(shift, zone) })}
          confirmLabel={t("shifts.delete")}
          onConfirm={() => void remove()}
          destructive
          pending={pending}
        />
      )}
    </>
  );
}
