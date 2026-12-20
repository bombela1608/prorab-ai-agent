import type { CalendarVisitFragment } from "@/generated/graphql/staff";
import { dateInZone, zonedToUtc } from "@/platform/time/zones";
import { overlaps } from "@/ui/calendar-layout";
import { formatDate } from "@/ui/format";
import { t } from "@/ui/messages";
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
  if (instant < now - STEP_LATE_HOURS * HOUR_MS) return { problem: t("calendar.tooOld") };
  return { value: new Date(instant).toISOString() };
}
