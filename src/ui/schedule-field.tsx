"use client";

import { AlertCircle, Plus, X } from "lucide-react";
import { useEffect, useId } from "react";
import { get, useFieldArray, useFormContext, type FieldValues } from "react-hook-form";
import { z } from "zod";
import { dayProblems, END_OF_DAY, EXCEPTION_NAME_MAX, TIME, WEEKDAYS, type BusinessHours } from "@/modules/company/business-hours";
import { Button } from "./button";
import { cn } from "./cn";
import { checkOnLeave, TextField } from "./fields";
import { useFormState } from "./form";
import { t } from "./messages";

// Opening hours per weekday with several intervals, "closed", and special days. The rules are those of the server, in
// src/modules/company/business-hours.ts. See docs/ui/components.md#schedulefield.

type Weekday = (typeof WEEKDAYS)[number];

/** Hours that a new interval suggests: the first of a day, and one after the last. */
const FIRST_HOURS = { from: "09:00", to: "17:00" };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The weekdays that "Copy Monday" fills. */
const COPY_TARGETS: Weekday[] = ["tue", "wed", "thu", "fri"];

const day = z
  .array(
    z.object({
      from: z.string().trim().regex(TIME, t("fields.schedule.timeFormat")),
      to: z
        .string()
        .trim()
        .refine((value) => TIME.test(value) || value === END_OF_DAY, t("fields.schedule.timeFormat")),
    }),
  )
  .superRefine((intervals, issues) => {
    for (const problem of dayProblems(intervals)) {
      issues.addIssue({ code: "custom", path: [problem.index, problem.part], message: t(`errors.${problem.reason}`) });
    }
  });

/** The check of a ScheduleField in the schema of a Form. Its messages come from the message files. */
export const scheduleSchema = z.object({
  weekly: z.object(Object.fromEntries(WEEKDAYS.map((weekday) => [weekday, day])) as Record<Weekday, typeof day>),
  exceptions: z
    .array(
      z.object({
        date: z.string().regex(ISO_DATE, t("errors.required")),
        name: z.string().trim().min(1, t("errors.required")).max(EXCEPTION_NAME_MAX, t("errors.tooLongMax", { max: EXCEPTION_NAME_MAX })),
        hours: day,
      }),
    )
    .superRefine((exceptions, issues) => {
      const seen = new Set<string>();
      exceptions.forEach((exception, index) => {
        if (exception.date && seen.has(exception.date)) issues.addIssue({ code: "custom", path: [index, "date"], message: t("errors.date_taken") });
        seen.add(exception.date);
      });
    }),
});

export type ScheduleValue = BusinessHours;

/** "9:00" or "900" as "09:00", so a person need not type the leading zero. Other text stays for the check. */
export function normaliseTime(text: string): string {
  const match = /^(\d{1,2}):?(\d{2})$/.exec(text.trim());
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : text.trim();
}

function ErrorText({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} className="flex items-center gap-1 text-sm font-medium text-danger">
      <AlertCircle aria-hidden size={16} />
      {text}
    </p>
  );
}

/** The intervals of one day: "Closed" when there are none. */
function Intervals({ path, dayLabel }: { path: string; dayLabel: string }) {
  const form = useFormContext<FieldValues>();
  const { fields, append, remove } = useFieldArray({ control: form.control, name: path });
  const baseId = useId();

  const leave = (field: string) => () =>
    checkOnLeave(() => {
      const value = form.getValues(field) as string;
      const normal = normaliseTime(value ?? "");
      if (normal !== value) form.setValue(field, normal, { shouldDirty: true });
      // The whole day is checked, so an overlap shows as soon as the second interval is complete.
      void form.trigger(path);
    });

  const addHours = () => {
    const last = fields.length > 0 ? (form.getValues(`${path}.${fields.length - 1}`) as { to: string }) : null;
    append(last && TIME.test(last.to) ? { from: last.to, to: END_OF_DAY } : FIRST_HOURS, { shouldFocus: true });
  };

  return (
    <div className="flex flex-col gap-2">
      {fields.length === 0 && <p className="text-base text-text-muted">{t("fields.schedule.closed")}</p>}
      {fields.map((item, index) => {
        const errorFrom = (get(form.formState.errors, `${path}.${index}.from`) as { message?: string } | undefined)?.message;
        const errorTo = (get(form.formState.errors, `${path}.${index}.to`) as { message?: string } | undefined)?.message;
        const errorId = `${baseId}-${index}-error`;
        const input = (part: "from" | "to", error: string | undefined) => {
          const name = `${path}.${index}.${part}`;
          const registered = form.register(name);
          return (
            <input
              {...registered}
              onBlur={(event) => {
                void registered.onBlur(event);
                leave(name)();
              }}
              inputMode="numeric"
              autoComplete="off"
              placeholder={part === "from" ? FIRST_HOURS.from : FIRST_HOURS.to}
              aria-label={t("fields.schedule.hoursLabel", { day: dayLabel, number: index + 1, part: t(`fields.schedule.${part}`) })}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className={cn("min-h-control-touch lg:min-h-control w-24 rounded-control border bg-surface px-3 text-base text-text", error ? "border-danger" : "border-border-input")}
            />
          );
        };
        return (
          <div key={item.id} className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              {input("from", errorFrom)}
              <span aria-hidden>–</span>
              {input("to", errorTo)}
              <Button tone="quiet" aria-label={t("fields.schedule.removeHours")} icon={<X aria-hidden size={16} />} onClick={() => remove(index)} />
            </div>
            {(errorFrom ?? errorTo) && <ErrorText id={errorId} text={(errorFrom ?? errorTo)!} />}
          </div>
        );
      })}
      <div>
        <Button tone="quiet" icon={<Plus aria-hidden size={16} />} onClick={addHours}>
          {fields.length === 0 ? t("fields.schedule.addHours") : t("fields.schedule.addMoreHours")}
        </Button>
      </div>
    </div>
  );
}

function SpecialDays({ path }: { path: string }) {
  const form = useFormContext<FieldValues>();
  const { fields, append, remove } = useFieldArray({ control: form.control, name: path });
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-base font-semibold text-text">{t("fields.schedule.specialDays")}</legend>
      <p className="text-sm text-text-muted">{t("fields.schedule.specialDaysHint")}</p>
      {fields.map((item, index) => {
        const label = t("fields.schedule.specialDayLabel", { number: index + 1 });
        return (
          <div key={item.id} role="group" aria-label={label} className="flex flex-col gap-3 rounded-card border border-border p-3">
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-start">
              <TextField name={`${path}.${index}.date`} label={t("fields.schedule.specialDate")} type="date" required />
              <TextField name={`${path}.${index}.name`} label={t("fields.schedule.specialName")} hint={t("fields.schedule.specialNameHint")} required />
              <Button tone="quiet" className="sm:mt-7" aria-label={t("fields.schedule.removeSpecialDay")} icon={<X aria-hidden size={16} />} onClick={() => remove(index)} />
            </div>
            <Intervals path={`${path}.${index}.hours`} dayLabel={label} />
          </div>
        );
      })}
      <div>
        <Button icon={<Plus aria-hidden size={16} />} onClick={() => append({ date: "", name: "", hours: [] }, { shouldFocus: true })}>
          {t("fields.schedule.addSpecialDay")}
        </Button>
      </div>
    </fieldset>
  );
}

export interface ScheduleFieldProps {
  /** The object of the hours in the form values, with `weekly` and `exceptions`. Check it with scheduleSchema. */
  name: string;
  label: string;
  hint?: string;
}

/** Opening hours per weekday, several intervals a day, "closed", and special days. See docs/ui/components.md#schedulefield. */
export function ScheduleField({ name, label, hint }: ScheduleFieldProps) {
  const form = useFormContext<FieldValues>();
  const state = useFormState();
  // Errors of the server inside the hours, such as businessHours.weekly.tue.1.from, then show at their interval.
  useEffect(() => state?.registerLabel(name, label), [state, name, label]);
  const copyMonday = () => {
    const monday = form.getValues(`${name}.weekly.mon`) as { from: string; to: string }[];
    for (const weekday of COPY_TARGETS) form.setValue(`${name}.weekly.${weekday}`, monday.map((interval) => ({ ...interval })), { shouldDirty: true });
    void form.trigger(`${name}.weekly`);
  };
  return (
    <fieldset className="flex flex-col gap-4">
      {/* A legend is no flex item, so the gap of the fieldset does not reach it: its own margin keeps the hint below it (#257). */}
      <legend className="mb-1 text-base font-semibold text-text">{label}</legend>
      {hint && <p className="text-sm text-text-muted">{hint}</p>}
      <div className="flex flex-col divide-y divide-border">
        {WEEKDAYS.map((weekday) => {
          const dayLabel = t(`fields.schedule.weekdays.${weekday}`);
          return (
            <div key={weekday} role="group" aria-label={dayLabel} className="grid gap-2 py-3 sm:grid-cols-[8rem_1fr]">
              <span className="pt-2 text-base font-medium text-text">{dayLabel}</span>
              <div className="flex min-w-0 flex-col items-start gap-2">
                <Intervals path={`${name}.weekly.${weekday}`} dayLabel={dayLabel} />
                {weekday === "mon" && (
                  <Button tone="quiet" onClick={copyMonday}>
                    {t("fields.schedule.copyToWeekdays")}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <SpecialDays path={`${name}.exceptions`} />
    </fieldset>
  );
}
