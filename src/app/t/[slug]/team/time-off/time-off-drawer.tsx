"use client";

import { useCallback, useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { TimeOffSaveDocument } from "@/generated/graphql/staff";
import { TIME_OFF_KINDS } from "@/modules/schedule/rules";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { Drawer } from "@/ui/drawer";
import { CheckboxField, SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { spanOf, valuesOf, type TimeOffRow, type TimeOffValues } from "./time-off-model";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{2}:\d{2}$/;

function Hours() {
  const allDay = useWatch({ name: "allDay" }) as boolean;
  if (allDay) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField name="fromTime" label={t("timeOff.fromTime")} type="time" required />
      <TextField name="toTime" label={t("timeOff.toTime")} type="time" required />
    </div>
  );
}

/** Adds or changes time off of an employee: whole days, or some hours of one day. */
export function TimeOffDrawer({
  entry,
  zone,
  today,
  employees,
  employeeId,
  listHref,
  onClose,
  onSaved,
}: {
  entry: TimeOffRow | null;
  zone: string;
  today: string;
  employees: { id: string; fullName: string }[];
  /** The employee of the filter, chosen first for new time off. */
  employeeId: string;
  listHref: string;
  onClose: () => void;
  onSaved: (saved: TimeOffRow) => void;
}) {
  const run = useRunChange();
  const [dirty, setDirty] = useState(false);
  const schema = useMemo(
    () =>
      z
        .object({
          employeeId: z.string().min(1, t("errors.required")),
          kind: z.enum(TIME_OFF_KINDS),
          fromDate: z.string().regex(ISO_DATE, t("errors.required")),
          toDate: z.string().regex(ISO_DATE, t("errors.required")),
          allDay: z.boolean(),
          fromTime: z.string(),
          toTime: z.string(),
        })
        .superRefine((values, context) => {
          if (!values.allDay) {
            if (!CLOCK.test(values.fromTime)) context.addIssue({ code: "custom", path: ["fromTime"], message: t("errors.required") });
            if (!CLOCK.test(values.toTime)) context.addIssue({ code: "custom", path: ["toTime"], message: t("errors.required") });
          }
          if (
            ISO_DATE.test(values.fromDate) &&
            ISO_DATE.test(values.toDate) &&
            (values.allDay || (CLOCK.test(values.fromTime) && CLOCK.test(values.toTime))) &&
            !spanOf(values, zone)
          ) {
            context.addIssue({ code: "custom", path: [values.allDay ? "toDate" : "toTime"], message: t("timeOff.endBeforeStart") });
          }
        }),
    [zone],
  );
  const defaults = useMemo(() => valuesOf(entry, zone, today, employeeId) as z.infer<typeof schema>, [entry, zone, today, employeeId]);
  const submit = useCallback(
    (values: TimeOffValues, attempt: Attempt) => {
      const span = spanOf(values, zone)!;
      return run(
        TimeOffSaveDocument,
        { id: entry?.id ?? null, employeeId: values.employeeId, kind: values.kind, startsAt: span.startsAt, endsAt: span.endsAt, version: entry ? attempt.version : null },
        "timeOffSave",
        attempt.key,
      );
    },
    [run, entry, zone],
  );
  const options = employees.map((employee) => ({ value: employee.id, label: employee.fullName }));
  if (entry && !options.some((option) => option.value === entry.employee.id)) options.unshift({ value: entry.employee.id, label: entry.employee.fullName });

  return (
    <Drawer open onClose={onClose} dirty={dirty} title={entry ? t("timeOff.editTitle", { name: entry.employee.fullName }) : t("timeOff.addTitle")}>
      <Form
        id={`time-off-${entry?.id ?? "new"}`}
        schema={schema}
        defaultValues={defaults}
        version={entry?.version}
        submit={submit}
        toValues={(current) => valuesOf(current as TimeOffRow, zone, today) as z.infer<typeof schema>}
        onDirtyChange={setDirty}
        onSaved={(saved) => onSaved(saved as TimeOffRow)}
        listHref={listHref}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <SelectField name="employeeId" label={t("timeOff.employee")} options={options} emptyLabel={t("timeOff.chooseEmployee")} required />
        <SelectField name="kind" label={t("timeOff.kindLabel")} options={TIME_OFF_KINDS.map((kind) => ({ value: kind, label: t(`timeOff.kind.${kind}`) }))} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="fromDate" label={t("timeOff.from")} type="date" required />
          <TextField name="toDate" label={t("timeOff.to")} type="date" required />
        </div>
        <CheckboxField name="allDay" label={t("timeOff.allDay")} plainLabel={t("timeOff.allDay")} hint={t("timeOff.allDayHint")} />
        <Hours />
      </Form>
    </Drawer>
  );
}
