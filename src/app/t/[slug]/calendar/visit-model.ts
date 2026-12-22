import type { CalendarVisitFragment } from "@/generated/graphql/staff";
import { dateInZone, zonedToUtc } from "@/platform/time/zones";
import { overlaps } from "@/ui/calendar-layout";
import type { Outcome } from "@/ui/data/outcome";
import { formatDate, formatMoment } from "@/ui/format";
import { hasMessage, t, type MessageKey } from "@/ui/messages";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";

export type Visit = CalendarVisitFragment;

export interface TimeOffEntry {
  id: string;
  kind: string;
  startsAt: string;
  endsAt: string;
  employee: { id: string };
}

/** The steps the office can report for an employee, in their order on the way. See the appointment workflow. */
export const STEPS = ["departed", "arrived", "started", "finished", "return_needed", "customer_absent"] as const;
export type Step = (typeof STEPS)[number];
/** Steps that need a reason; "finished" takes an optional note. See MVP-B7. */
export const REASON_STEPS: ReadonlySet<Step> = new Set(["return_needed", "customer_absent"]);

/**
 * The planned day of a visit, such as "December 22, 2026", when it is not today in the time zone; null on its day.
 * Starting a visit on another day asks first (#238): crews come early or late, but a start days away is mostly a
 * wrong tap. The server allows it, and the times of the steps are the actual ones.
 */
export function otherPlannedDay(visit: { startsAt: string }, zone: string, now: Date): string | null {
  return dateInZone(new Date(visit.startsAt), zone) === dateInZone(now, zone) ? null : formatDate(visit.startsAt, zone);
}

/** A step may be reported this long after it happened. See MVP-B7. */
export const STEP_LATE_HOURS = 24;
/** A time up to this far ahead counts as now. See MVP-B7. */
export const STEP_AHEAD_MINUTES = 5;

/** Visits whose time and employees can still change. See MVP-B7. */
const MOVABLE = new Set(["SCHEDULED", "EN_ROUTE"]);

export const customerOf = (visit: Visit) => visit.order?.customer.displayName ?? t("calendar.noCustomer");
export const servicesOf = (visit: Visit) => visit.order?.lines.map((line) => line.catalogItem?.name ?? line.description).join(", ") ?? "";

/** True if the visit can be dragged: it can be moved, and it has neither started nor ended. */
export function canMove(visit: Visit, manage: boolean): boolean {
  return manage && MOVABLE.has(visit.status) && visit.allowedEvents.includes("rescheduled");
}

/** The steps this person can report now. */
export function stepsOf(visit: Visit): Step[] {
  return STEPS.filter((step) => visit.allowedEvents.includes(step));
}

/** The reasons the server gives why a visit no longer fits, in its order (PILOT-B6). */
export const CONFLICTS = ["outside_hours", "time_off", "skill_missing", "travel_time"] as const;

/**
 * Why a visit no longer fits, as short texts in the order the server gives them. Time off of an employee during the
 * visit also counts when the server does not name it, such as for a visit that has started. A reason this page does not
 * know yet shows as a general one, so a visit with a reason is never shown as fitting.
 */
export function conflictTexts(visit: Visit, timeOff: TimeOffEntry[]): string[] {
  const reasons = [...visit.conflicts];
  if (!reasons.includes("time_off") && awayDuring(visit, timeOff).length > 0) reasons.splice(reasons.includes("outside_hours") ? 1 : 0, 0, "time_off");
  return [...new Set(reasons.map((reason) => {
    const key = `calendar.conflict.${reason}`;
    return hasMessage(key) ? t(key as MessageKey) : t("calendar.conflict.other");
  }))];
}

/** The travel to the next visit of the day, such as "30 min to the next visit", or null without one or at the same place. */
export function travelText(visit: Visit): string | null {
  return visit.travelMinutesAfter ? t("calendar.travelAfter", { minutes: visit.travelMinutesAfter }) : null;
}

/** The employees of a visit who have time off during it. */
export function awayDuring(visit: Visit, timeOff: TimeOffEntry[]): { id: string; fullName: string }[] {
  return visit.assignees.filter((employee) => timeOff.some((entry) => entry.employee.id === employee.id && overlaps(entry, visit)));
}

/**
 * The moment of a reported step: now, or a local date and time of the location. The text of the problem instead if
 * that time is not complete or does not exist, or is more than 5 minutes ahead or more than 24 hours ago.
 */
export function occurredAt(choice: { when: "now" | "earlier"; at: string }, zone: string, now: number): { value: string } | { problem: string } {
  if (choice.when === "now") return { value: new Date(now).toISOString() };
  const [date, time] = choice.at.split("T");
  if (!date || !time) return { problem: t("errors.required") };
  const local = zonedToUtc(date, time.slice(0, 5), zone);
  if (!local) return { problem: t("errors.invalid") };
  const instant = local.getTime();
  if (instant > now + STEP_AHEAD_MINUTES * MINUTE_MS) return { problem: t("calendar.inFuture") };
  if (instant < now - STEP_LATE_HOURS * HOUR_MS) return { problem: t("calendar.tooOld", { hours: STEP_LATE_HOURS }) };
  return { value: new Date(instant).toISOString() };
}

/** The end of a visit: its time on the day it starts, and its day and time when it ends on another day (#161). */
export function endText(visit: { startsAt: string; endsAt: string }, zone: string): string {
  const moment = formatMoment(visit.endsAt, zone);
  const sameDay = dateInZone(new Date(visit.startsAt), zone) === dateInZone(new Date(Date.parse(visit.endsAt) - 1), zone);
  return sameDay ? (moment.split(", ").at(-1) ?? moment) : moment;
}

/**
 * The time of a step when it is sent. An "earlier" time that became too old while the form was open is refused on its
 * field, so the person chooses again, instead of being replaced by now without asking (#161).
 */
export function stepTime(choice: { when: "now" | "earlier"; at: string }, zone: string, now: number): { value: string } | Extract<Outcome<never>, { kind: "refused" }> {
  const moment = occurredAt(choice, zone, now);
  if ("value" in moment) return moment;
  return { kind: "refused", errors: [{ code: "VALIDATION", reason: null, message: moment.problem, field: ["at"] }], current: null };
}

/**
 * The copy the page already has when a reload brings the same content, so what is drawn from it stays (#161: every live
 * reload made all events of the calendar again, because time off came as a new array).
 */
export function sameOr<Value>(previous: Value | undefined, next: Value): Value {
  return previous !== undefined && JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}
