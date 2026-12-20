import { openIntervalsOn, type BusinessHours } from "@/modules/company/business-hours";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { SLOT_STEP_MINUTES } from "./rules";
import { DAY_MS } from "@/platform/time/units";

// Free time of employees = opening hours of the location − time off − visits and valid holds. The whole duration must
// fit into one interval of opening hours. Starts are on quarter hours of the wall clock of the location, so on the two
// days when the clock changes they still match the opening hours. See MVP-B7 in docs/milestones/mvp/backend.md.

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;

/** A time when an employee is not free: a visit, a valid hold or time off, as instants in ms, the end not included. */
export interface Busy {
  employeeId: string;
  from: number;
  to: number;
}

export interface FreeSlot {
  startsAt: Date;
  endsAt: Date;
  /** Each of them can do the visit alone. */
  employeeIds: string[];
}

const clock = (minutes: number) => `${String(Math.floor(minutes / MINUTES_PER_HOUR)).padStart(2, "0")}:${String(minutes % MINUTES_PER_HOUR).padStart(2, "0")}`;
const nextDate = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** The instant of minutes since midnight of a local date; 1440 is the midnight that ends the day. */
function instantOf(date: string, minutes: number, zone: string): Date {
  return minutes >= MINUTES_PER_DAY ? zonedToUtcOrThrow(nextDate(date), clock(minutes - MINUTES_PER_DAY), zone) : zonedToUtcOrThrow(date, clock(minutes), zone);
}

/** The wall clock of an instant in a zone is the time it was made from: false for a time the clock skips. */
function exists(instant: Date, date: string, minutes: number, zone: string): boolean {
  if (dateInZone(instant, zone) !== date) return false;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(instant);
  const read = Number(parts.find((part) => part.type === "hour")!.value) * MINUTES_PER_HOUR + Number(parts.find((part) => part.type === "minute")!.value);
  return read === minutes;
}

/** The first instant after the last day of an employee, in the zone of the location: from then on they have no time. */
export const afterLastDay = (leftOn: Date, zone: string): Date => zonedToUtcOrThrow(nextDate(leftOn.toISOString().slice(0, 10)), "00:00", zone);

/** Busy times of one employee, sorted by start, with the latest end of each prefix. */
interface BusyOf {
  starts: number[];
  latestEnds: number[];
}

/** Busy times grouped by employee and sorted, so a check costs a binary search instead of a walk of the whole list. */
function busyIndex(busy: readonly Busy[]): Map<string, BusyOf> {
  const groups = new Map<string, Busy[]>();
  for (const entry of busy) {
    const own = groups.get(entry.employeeId);
    if (own) own.push(entry);
    else groups.set(entry.employeeId, [entry]);
  }
  const index = new Map<string, BusyOf>();
  for (const [employeeId, entries] of groups) {
    entries.sort((a, b) => a.from - b.from);
    const latestEnds: number[] = [];
    for (const [position, entry] of entries.entries()) latestEnds.push(Math.max(entry.to, position > 0 ? latestEnds[position - 1] : Number.NEGATIVE_INFINITY));
    index.set(employeeId, { starts: entries.map((entry) => entry.from), latestEnds });
  }
  return index;
}

/** True if a busy time of the employee overlaps the span. Touching ends do not overlap. */
function isBusy(index: Map<string, BusyOf>, employeeId: string, from: number, to: number): boolean {
  const own = index.get(employeeId);
  if (!own) return false;
  // The busy times that start before the span ends; one of them overlaps if the latest of their ends is after its start.
  let low = 0;
  let high = own.starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (own.starts[middle] < to) low = middle + 1;
    else high = middle;
  }
  return low > 0 && own.latestEnds[low - 1] > from;
}

/**
 * The free starts in a period, earliest first, at most `limit`. A start before `earliest` (now, or the start of the
 * period) is left out. Each start lists the employees who are free for the whole duration.
 */
export function freeSlots(input: {
  hours: Pick<BusinessHours, "weekly"> & { exceptions?: BusinessHours["exceptions"] };
  zone: string;
  from: Date;
  to: Date;
  earliest: Date;
  durationMinutes: number;
  employeeIds: readonly string[];
  busy: readonly Busy[];
  limit: number;
}): FreeSlot[] {
  const { hours, zone, durationMinutes, employeeIds, limit } = input;
  const busy = busyIndex(input.busy);
  const earliest = Math.max(input.from.getTime(), input.earliest.getTime());
  const slots: FreeSlot[] = [];
  const last = dateInZone(input.to, zone);
  for (let date = dateInZone(new Date(earliest), zone); date <= last && slots.length < limit; date = nextDate(date)) {
    for (const open of openIntervalsOn(hours, date)) {
      const first = Math.ceil(open.from / SLOT_STEP_MINUTES) * SLOT_STEP_MINUTES;
      for (let minutes = first; minutes + durationMinutes <= open.to && slots.length < limit; minutes += SLOT_STEP_MINUTES) {
        const startsAt = instantOf(date, minutes, zone);
        if (!exists(startsAt, date, minutes, zone)) continue;
        if (startsAt.getTime() < earliest || startsAt.getTime() >= input.to.getTime()) continue;
        const endsAt = instantOf(date, minutes + durationMinutes, zone);
        const free = employeeIds.filter((employeeId) => !isBusy(busy, employeeId, startsAt.getTime(), endsAt.getTime()));
        if (free.length > 0) slots.push({ startsAt, endsAt, employeeIds: free });
      }
    }
  }
  return slots;
}

/**
 * True if a span lies in one interval of opening hours, in the wall clock of the zone. A span over midnight never does:
 * work after midnight is an interval of the next day.
 */
export function withinOpeningHours(hours: Pick<BusinessHours, "weekly"> & { exceptions?: BusinessHours["exceptions"] }, zone: string, startsAt: Date, endsAt: Date): boolean {
  const date = dateInZone(startsAt, zone);
  for (const open of openIntervalsOn(hours, date)) {
    if (instantOf(date, open.from, zone).getTime() <= startsAt.getTime() && endsAt.getTime() <= instantOf(date, open.to, zone).getTime()) return true;
  }
  return false;
}
