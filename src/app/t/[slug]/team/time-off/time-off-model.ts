import type { TimeOffRowFragment } from "@/generated/graphql/staff";
import { LIST_PERIOD_MAX_DAYS } from "@/modules/schedule/rules";
import { dateInZone, zonedToUtc, zonedToUtcOrThrow } from "@/platform/time/zones";
import { addDays, isDate, minutesInDay, timeOfMinutes } from "@/ui/calendar-layout";
import { formatDay, formatMoment } from "@/ui/format";

// Time off in the form: whole days from one date to another, or some hours of one day, in the zone of the location.
// It is stored as two instants, the end not included. See MVP-B7.

export type TimeOffRow = TimeOffRowFragment;

export const EMPLOYEE_PARAM = "employee";
export const WHEN_PARAM = "when";
export const PAST = "past";
/** How far the list looks ahead from today, and back for the past, in days. */
export const LIST_DAYS = 366;
/** Days of one request of the list. One day less than the limit of `timeOff`, so a change of clock never passes it. */
const REQUEST_DAYS = LIST_PERIOD_MAX_DAYS - 1;
/** The hours a new entry of some hours suggests. */
const DEFAULT_HOURS = { from: "09:00", to: "13:00" };
const MIDNIGHT = "00:00";

export interface TimeOffValues {
  employeeId: string;
  kind: string;
  fromDate: string;
  toDate: string;
  allDay: boolean;
  fromTime: string;
  toTime: string;
}

/** True if the instant is a local midnight. */
const atMidnight = (instant: string, zone: string) => minutesInDay(instant, dateInZone(new Date(instant), zone), zone) === 0;

/** True for time off of whole days: from a midnight to a midnight. */
export function isWholeDays(entry: { startsAt: string; endsAt: string }, zone: string): boolean {
  return atMidnight(entry.startsAt, zone) && atMidnight(entry.endsAt, zone);
}

/** The last day of time off: the day of the moment before its end. */
export function lastDay(entry: { endsAt: string }, zone: string): string {
  return dateInZone(new Date(Date.parse(entry.endsAt) - 1), zone);
}

/** The values of the form for an entry, or for a new one of one day today. */
export function valuesOf(entry: TimeOffRow | null, zone: string, today: string, employeeId = ""): TimeOffValues {
  if (!entry) return { employeeId, kind: "vacation", fromDate: today, toDate: today, allDay: true, fromTime: DEFAULT_HOURS.from, toTime: DEFAULT_HOURS.to };
  const fromDate = dateInZone(new Date(entry.startsAt), zone);
  const allDay = isWholeDays(entry, zone);
  const clock = (instant: string) => timeOfMinutes(minutesInDay(instant, dateInZone(new Date(instant), zone), zone));
  return {
    employeeId: entry.employee.id,
    kind: entry.kind,
    fromDate,
    toDate: allDay ? lastDay(entry, zone) : dateInZone(new Date(entry.endsAt), zone),
    allDay,
    fromTime: allDay ? DEFAULT_HOURS.from : clock(entry.startsAt),
    toTime: allDay ? DEFAULT_HOURS.to : clock(entry.endsAt),
  };
}

/**
 * The instants of the values: whole days end at the midnight after the last day. Null if a date or time it needs is not
 * filled in or does not exist, or if the end is not after the start.
 */
export function spanOf(values: Pick<TimeOffValues, "fromDate" | "toDate" | "allDay" | "fromTime" | "toTime">, zone: string): { startsAt: string; endsAt: string } | null {
  const startsAt = zonedToUtc(values.fromDate, values.allDay ? MIDNIGHT : values.fromTime, zone);
  // addDays would turn a day that does not exist, as February 30, into one that does, so the last day is checked first.
  const endsAt = values.allDay ? (isDate(values.toDate) ? zonedToUtc(addDays(values.toDate, 1), MIDNIGHT, zone) : null) : zonedToUtc(values.toDate, values.toTime, zone);
  if (!startsAt || !endsAt) return null;
  return endsAt > startsAt ? { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() } : null;
}

/** The start and end as people read them: days for whole days, else day and time. */
export function shownSpan(entry: { startsAt: string; endsAt: string }, zone: string): { from: string; to: string } {
  if (isWholeDays(entry, zone)) return { from: formatDay(entry.startsAt, zone), to: formatDay(zonedToUtcOrThrow(lastDay(entry, zone), "12:00", zone).toISOString(), zone) };
  return { from: formatMoment(entry.startsAt, zone), to: formatMoment(entry.endsAt, zone) };
}

/**
 * The periods the list shows, one per request: from today on, or the past year. `timeOff` takes a limited period, so
 * the year is split into parts that follow each other.
 */
export function listPeriods(when: string | null, today: string, zone: string): { from: string; to: string }[] {
  const start = (date: string) => zonedToUtcOrThrow(date, MIDNIGHT, zone).toISOString();
  const first = when === PAST ? addDays(today, -LIST_DAYS) : today;
  const last = when === PAST ? today : addDays(today, LIST_DAYS);
  const periods = [];
  for (let day = first; day < last; day = addDays(day, REQUEST_DAYS)) {
    const end = addDays(day, REQUEST_DAYS) < last ? addDays(day, REQUEST_DAYS) : last;
    periods.push({ from: start(day), to: start(end) });
  }
  return periods;
}

/**
 * The visits of a saved entry as the page names them: the count of all of them, and the times of those loaded, with
 * "…" when more were not loaded (#159).
 */
export function visitsInside(found: { nodes: readonly { startsAt: string }[]; totalCount?: number | null; pageInfo: { hasNextPage: boolean } }, zone: string): { count: number; times: string } {
  const times = found.nodes.map((visit) => formatMoment(visit.startsAt, zone));
  if (found.pageInfo.hasNextPage) times.push("…");
  return { count: Math.max(found.totalCount ?? 0, found.nodes.length), times: times.join(", ") };
}

/**
 * The employees of the filter: those who work today, and those who left within the past of the list, whose time off
 * Past still shows (#159). New time off is only for those who work today.
 */
export function filterEmployees<T extends { leftOn: string | null }>(employees: readonly T[], today: string): T[] {
  const firstPastDay = addDays(today, -LIST_DAYS);
  return employees.filter((employee) => !employee.leftOn || employee.leftOn >= firstPastDay);
}
