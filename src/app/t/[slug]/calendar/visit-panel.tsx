"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import {
  VisitArriveDocument,
  VisitCancelDocument,
  VisitCustomerAbsentDocument,
  VisitDepartDocument,
  VisitFinishDocument,
  VisitReassignDocument,
  VisitRescheduleDocument,
  VisitReturnNeededDocument,
  VisitStartDocument,
} from "@/generated/graphql/staff";
import { dateInZone } from "@/platform/time/zones";
import { instantOf, minutesInDay, MINUTES_PER_HOUR, STEP_MINUTES, timeOfMinutes } from "@/ui/calendar-layout";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { Drawer } from "@/ui/drawer";
import { ChecksField, SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatAddress, formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { orderHref } from "../orders/order-paths";
import { awayDuring, canMove, conflictTexts, customerOf, endText, occurredAt, otherPlannedDay, REASON_STEPS, servicesOf, stepsOf, stepTime, travelText, type Step, type TimeOffEntry, type Visit } from "./visit-model";
import { MINUTE_MS } from "@/platform/time/units";

/** Longest reason or note. See "Texts" in docs/milestones/README.md#values. */
const TEXT_MAX = 2000;
const SECONDS_PER_MINUTE = 60;
/** "Earlier" first suggests this many minutes ago, which is often when an employee forgot to report. */
const EARLIER_SUGGESTION_MINUTES = 30;

/** The time when a form is checked, which is after the render. */
const clock = () => Date.now();

type Mode = "details" | "move" | "reassign" | "cancel" | Step;

interface PanelProps {
  slug: string;
  visit: Visit;
  zone: string;
  timeOff: TimeOffEntry[];
  /** The employees a visit can be given to. */
  employees: { id: string; fullName: string }[];
  can: { manage: boolean; report: boolean; openOrder: boolean };
  onClose: () => void;
  /** After a change, with the saved visit. */
  onChanged: (visit: Visit) => void;
}

const STEP_RUNS = {
  departed: { document: VisitDepartDocument, field: "appointmentDepart" },
  arrived: { document: VisitArriveDocument, field: "appointmentArrive" },
  started: { document: VisitStartDocument, field: "appointmentStart" },
  finished: { document: VisitFinishDocument, field: "appointmentFinish" },
  return_needed: { document: VisitReturnNeededDocument, field: "appointmentReturnNeeded" },
  customer_absent: { document: VisitCustomerAbsentDocument, field: "appointmentCustomerAbsent" },
} as const;

const employeesSchema = z.array(z.string()).min(1, t("errors.required"));

function MoveForm({
  visit,
  zone,
  options,
  onSaved,
  onBack,
}: {
  visit: Visit;
  zone: string;
  options: { value: string; label: string }[];
  onSaved: (visit: Visit) => void;
  onBack: () => void;
}) {
  const run = useRunChange();
  const schema = useMemo(
    () =>
      z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, t("errors.required")), start: z.string().regex(/^\d{2}:\d{2}$/, t("errors.required")), employees: employeesSchema }),
    [],
  );
  const date = dateInZone(new Date(visit.startsAt), zone);
  const defaults = useMemo(
    () => ({ date, start: timeOfMinutes(minutesInDay(visit.startsAt, date, zone)), employees: visit.assignees.map((employee) => employee.id) }),
    [date, visit.startsAt, visit.assignees, zone],
  );
  const length = Date.parse(visit.endsAt) - Date.parse(visit.startsAt);
  const submit = useCallback(
    (values: z.infer<typeof schema>, attempt: Attempt) => {
      const [hour, minute] = values.start.split(":").map(Number);
      const startsAt = instantOf(values.date, hour * MINUTES_PER_HOUR + minute, zone);
      const endsAt = new Date(Date.parse(startsAt) + length).toISOString();
      return run(VisitRescheduleDocument, { id: visit.id, startsAt, endsAt, employeeIds: values.employees, version: attempt.version }, "appointmentReschedule", attempt.key);
    },
    [run, visit.id, zone, length],
  );
  return (
    <Form
      id={`move-${visit.id}`}
      schema={schema}
      defaultValues={defaults}
      version={visit.version}
      submit={submit}
      onSaved={(saved) => onSaved(saved as Visit)}
      submitLabel={t("calendar.move")}
      secondaryActions={<Button onClick={onBack}>{t("calendar.back")}</Button>}
    >
      <h3 className="font-semibold">{t("calendar.moveTitle")}</h3>
      <TextField name="date" label={t("calendar.date")} type="date" required />
      <TextField name="start" label={t("calendar.start")} type="time" step={STEP_MINUTES * SECONDS_PER_MINUTE} required />
      <ChecksField name="employees" label={t("calendar.whoComes")} options={options} required />
    </Form>
  );
}

function ReassignForm({ visit, options, onSaved, onBack }: { visit: Visit; options: { value: string; label: string }[]; onSaved: (visit: Visit) => void; onBack: () => void }) {
  const run = useRunChange();
  const schema = useMemo(() => z.object({ employees: employeesSchema }), []);
  const defaults = useMemo(() => ({ employees: visit.assignees.map((employee) => employee.id) }), [visit.assignees]);
  const submit = useCallback(
    (values: z.infer<typeof schema>, attempt: Attempt) =>
      run(VisitReassignDocument, { id: visit.id, employeeIds: values.employees, version: attempt.version }, "appointmentReassign", attempt.key),
    [run, visit.id],
  );
  return (
    <Form
      id={`reassign-${visit.id}`}
      schema={schema}
      defaultValues={defaults}
      version={visit.version}
      submit={submit}
      onSaved={(saved) => onSaved(saved as Visit)}
      submitLabel={t("calendar.reassign")}
      secondaryActions={<Button onClick={onBack}>{t("calendar.back")}</Button>}
    >
      <ChecksField name="employees" label={t("calendar.whoComes")} options={options} required />
    </Form>
  );
}

function CancelForm({ visit, onSaved, onBack }: { visit: Visit; onSaved: (visit: Visit) => void; onBack: () => void }) {
  const run = useRunChange();
  const schema = useMemo(() => z.object({ reason: z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })) }), []);
  const defaults = useMemo(() => ({ reason: "" }), []);
  const submit = useCallback(
    (values: z.infer<typeof schema>, attempt: Attempt) =>
      run(VisitCancelDocument, { id: visit.id, reason: values.reason.trim(), version: attempt.version }, "appointmentCancel", attempt.key),
    [run, visit.id],
  );
  return (
    <Form
      id={`cancel-${visit.id}`}
      schema={schema}
      defaultValues={defaults}
      version={visit.version}
      submit={submit}
      onSaved={(saved) => onSaved(saved as Visit)}
      submitLabel={t("calendar.cancel")}
      secondaryActions={<Button onClick={onBack}>{t("calendar.keep")}</Button>}
    >
      <p className="text-text-muted">{t("calendar.cancelHint")}</p>
      <TextField name="reason" label={t("calendar.cancelReason")} multiline required />
    </Form>
  );
}

function WhenField() {
  const when = useWatch({ name: "when" }) as string;
  return when === "earlier" ? <TextField name="at" label={t("calendar.occurredAt")} type="datetime-local" required /> : null;
}

function StepForm({ visit, step, zone, onSaved, onBack }: { visit: Visit; step: Step; zone: string; onSaved: (visit: Visit) => void; onBack: () => void }) {
  const run = useRunChange();
  const needsReason = REASON_STEPS.has(step);
  // A start on another day than the planned one says so on the form, which is the confirmation (#238).
  const [plannedDay] = useState(() => (step === "started" ? otherPlannedDay(visit, zone, new Date()) : null));
  const schema = useMemo(
    () =>
      z
        .object({
          when: z.enum(["now", "earlier"]),
          at: z.string(),
          text: needsReason ? z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })) : z.string().trim().max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })),
        })
        .superRefine((values, context) => {
          const moment = occurredAt(values, zone, clock());
          if ("problem" in moment) context.addIssue({ code: "custom", path: ["at"], message: moment.problem });
        }),
    [needsReason, zone],
  );
  const [defaults] = useState(() => {
    const earlier = new Date(Date.now() - EARLIER_SUGGESTION_MINUTES * MINUTE_MS).toISOString();
    const date = dateInZone(new Date(earlier), zone);
    return { when: "now" as "now" | "earlier", at: `${date}T${timeOfMinutes(minutesInDay(earlier, date, zone))}`, text: "" };
  });
  const submit = useCallback(
    (values: z.infer<typeof schema>, attempt: Attempt) => {
      const moment = stepTime(values, zone, Date.now());
      if (!("value" in moment)) return Promise.resolve(moment);
      const text = values.text.trim();
      const common = { id: visit.id, occurredAt: moment.value, version: attempt.version };
      switch (step) {
        case "finished":
          return run(STEP_RUNS.finished.document, { ...common, note: text || null }, STEP_RUNS.finished.field, attempt.key);
        case "return_needed":
          return run(STEP_RUNS.return_needed.document, { ...common, reason: text }, STEP_RUNS.return_needed.field, attempt.key);
        case "customer_absent":
          return run(STEP_RUNS.customer_absent.document, { ...common, reason: text }, STEP_RUNS.customer_absent.field, attempt.key);
        case "departed":
          return run(STEP_RUNS.departed.document, common, STEP_RUNS.departed.field, attempt.key);
        case "arrived":
          return run(STEP_RUNS.arrived.document, common, STEP_RUNS.arrived.field, attempt.key);
        case "started":
          return run(STEP_RUNS.started.document, common, STEP_RUNS.started.field, attempt.key);
      }
    },
    [run, visit.id, step, zone],
  );
  return (
    <Form
      id={`step-${visit.id}-${step}`}
      schema={schema}
      defaultValues={defaults}
      version={visit.version}
      submit={submit}
      onSaved={(saved) => onSaved(saved as Visit)}
      submitLabel={t(`calendar.step.${step}`)}
      secondaryActions={<Button onClick={onBack}>{t("calendar.back")}</Button>}
    >
      <h3 className="font-semibold">{t(`calendar.step.${step}`)}</h3>
      {plannedDay && <Callout tone="warning">{t("work.startOtherDay.text", { day: plannedDay })}</Callout>}
      <SelectField
        name="when"
        label={t("calendar.occurred")}
        options={[
          { value: "now", label: t("calendar.now") },
          { value: "earlier", label: t("calendar.earlier") },
        ]}
        required
      />
      <WhenField />
      {(needsReason || step === "finished") && <TextField name="text" label={needsReason ? t("calendar.reason") : t("calendar.note")} multiline required={needsReason} />}
    </Form>
  );
}

/**
 * A visit in the calendar: customer, address, employees, status and the order. From here it is moved, given to others
 * or cancelled, and the office reports its steps for employees without a login or a working phone.
 */
export function VisitPanel({ slug, visit, zone, timeOff, employees, can, onClose, onChanged }: PanelProps) {
  const [mode, setMode] = useState<Mode>("details");
  const toast = useToast();
  const options = useMemo(() => {
    const all = new Map(employees.map((employee) => [employee.id, employee.fullName]));
    for (const employee of visit.assignees) all.set(employee.id, employee.fullName);
    return [...all].map(([value, label]) => ({ value, label }));
  }, [employees, visit.assignees]);
  const saved = (message: string) => (next: Visit) => {
    setMode("details");
    toast({ tone: "success", message });
    onChanged(next);
  };
  const away = awayDuring(visit, timeOff);
  const conflicts = conflictTexts(visit, timeOff);
  const travel = travelText(visit);
  const steps = can.report ? stepsOf(visit) : [];
  const names = visit.assignees.map((employee) => employee.fullName).join(", ");
  const end = endText(visit, zone);
  const back = () => setMode("details");

  return (
    <Drawer open onClose={onClose} title={t("calendar.visitTitle", { customer: customerOf(visit) })}>
      {mode === "details" && (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <dt className="text-text-muted">{t("calendar.services")}</dt>
            <dd>{servicesOf(visit) || "—"}</dd>
            <dt className="text-text-muted">{t("calendar.when")}</dt>
            <dd>
              {formatMoment(visit.startsAt, zone)}–{end}
            </dd>
            <dt className="text-text-muted">{t("calendar.status")}</dt>
            <dd>
              <StatusBadge machine="appointment" state={visit.status} />
            </dd>
            <dt className="text-text-muted">{t("calendar.employees")}</dt>
            <dd>{names || "—"}</dd>
            <dt className="text-text-muted">{t("calendar.address")}</dt>
            <dd>
              {visit.address ? formatAddress(visit.address.address) : t("calendar.atLocation")}
              {visit.address?.accessNotes && <span className="block text-text-muted">{visit.address.accessNotes}</span>}
            </dd>
            {visit.order && (
              <>
                <dt className="text-text-muted">{t("calendar.order")}</dt>
                <dd>
                  {can.openOrder ? (
                    <Link href={orderHref(slug, visit.order.id)} className="font-medium text-brand underline">
                      {t("calendar.openOrder", { number: visit.order.number })}
                    </Link>
                  ) : (
                    visit.order.number
                  )}
                </dd>
              </>
            )}
          </dl>
          {conflicts.length > 0 && (
            <Callout tone="warning" title={t("calendar.conflictsTitle")}>
              <ul className="list-disc pl-5">
                {conflicts.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
              {away.length > 0 && <p>{t("calendar.timeOffWarning", { names: away.map((employee) => employee.fullName).join(", ") })}</p>}
              <p>{t("calendar.conflictsHint")}</p>
            </Callout>
          )}
          {travel && <p className="text-sm text-text-muted">{travel}</p>}
          {visit.status === "HELD" && visit.holdExpiresAt && <Callout tone="info">{t("calendar.holdNote", { time: formatMoment(visit.holdExpiresAt, zone) })}</Callout>}
          {can.manage && (canMove(visit, can.manage) || visit.allowedEvents.includes("reassigned") || visit.allowedEvents.includes("cancelled")) && (
            <div className="flex flex-wrap gap-2">
              {canMove(visit, can.manage) && <Button onClick={() => setMode("move")}>{t("calendar.move")}</Button>}
              {visit.allowedEvents.includes("reassigned") && <Button onClick={() => setMode("reassign")}>{t("calendar.reassign")}</Button>}
              {visit.allowedEvents.includes("cancelled") && (
                <Button tone="danger" onClick={() => setMode("cancel")}>
                  {t("calendar.cancel")}
                </Button>
              )}
            </div>
          )}
          {steps.length > 0 && (
            <section aria-labelledby={`report-${visit.id}`} className="flex flex-col gap-2 border-t border-border pt-4">
              <h3 id={`report-${visit.id}`} className="font-semibold">
                {t("calendar.report", { names })}
              </h3>
              <p className="text-sm text-text-muted">{t("calendar.reportHint")}</p>
              <div className="flex flex-wrap gap-2">
                {steps.map((step) => (
                  <Button key={step} tone={step === "started" || step === "finished" ? "primary" : "secondary"} onClick={() => setMode(step)}>
                    {t(`calendar.step.${step}`)}
                  </Button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      {mode === "move" && <MoveForm visit={visit} zone={zone} options={options} onSaved={saved(t("calendar.moved"))} onBack={back} />}
      {mode === "reassign" && <ReassignForm visit={visit} options={options} onSaved={saved(t("calendar.reassigned"))} onBack={back} />}
      {mode === "cancel" && <CancelForm visit={visit} onSaved={saved(t("calendar.cancelled"))} onBack={back} />}
      {mode !== "details" && mode !== "move" && mode !== "reassign" && mode !== "cancel" && (
        <StepForm visit={visit} step={mode} zone={zone} onSaved={saved(t("calendar.reported", { step: t(`calendar.step.${mode}`) }))} onBack={back} />
      )}
    </Drawer>
  );
}
