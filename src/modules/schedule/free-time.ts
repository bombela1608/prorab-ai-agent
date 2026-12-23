import { openIntervalsOn, type BusinessHours } from "@/modules/company/business-hours";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { SLOT_STEP_MINUTES } from "./rules";
import { DAY_MS, MINUTE_MS } from "@/platform/time/units";
import { mondayOf, type ShiftPlan, type Window } from "./availability";

// Free time of employees = their working time − time off − visits and valid holds. Working time is the opening hours
// of the location, or the shifts in a week with a shift (PILOT-B6). The whole duration must fit into one interval of it. Starts are on quarter hours of the wall clock of the location, so on the two
// days when the clock changes they still match the opening hours. See MVP-B7 in docs/milestones/mvp/backend.md.

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;

/** A time when an employee is not free: a visit, a valid hold or time off, as instants in ms, the end not included. */
export interface Busy {
  employeeId: string;
  from: number;
  to: number;
  /** A visit or hold, not time off: a team is chosen by the fewest visits on the day (PILOT-B6). */
  visit?: boolean;
}

export interface FreeSlot {
  startsAt: Date;
  endsAt: Date;
  /** Each of them can do the visit alone. */
  employeeIds: string[];
  /** The people who must come together when no one can do it alone; then employeeIds is empty (PILOT-B6). */
  team: string[];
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

/** Windows of one employee, sorted by start, that do not overlap. */
function covers(windows: readonly Window[] | undefined, from: number, to: number): boolean {
  if (!windows || windows.length === 0) return false;
  // The last window that starts at or before the span; the span fits if it also ends in it.
  let low = 0;
  let high = windows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (windows[middle].from <= from) low = middle + 1;
    else high = middle;
  }
  return low > 0 && windows[low - 1].to >= to;
}

/** The opening hours of the dates from `first` to `last` as windows, in the wall clock of the zone. */
function openingWindows(hours: Hours, zone: string, first: string, last: string): Map<string, Window[]> {
  const byDate = new Map<string, Window[]>();
  for (let date = first; date <= last; date = nextDate(date)) {
    byDate.set(
      date,
      openIntervalsOn(hours, date).map((open) => ({ from: instantOf(date, open.from, zone).getTime(), to: instantOf(date, open.to, zone).getTime() })),
    );
  }
  return byDate;
}

type Hours = Pick<BusinessHours, "weekly"> & { exceptions?: BusinessHours["exceptions"] };

/**
 * Windows sorted by start, where windows that touch or overlap are one: shifts of 08-12 and 12-16 are a day of work,
 * and a visit of 11-13 fits in it. Between opening hours a break is usual and stays.
 */
function joined(windows: Window[]): Window[] {
  const sorted = [...windows].sort((a, b) => a.from - b.from);
  const result: Window[] = [];
  for (const window of sorted) {
    const last = result.at(-1);
    if (last && window.from <= last.to) last.to = Math.max(last.to, window.to);
    else result.push({ ...window });
  }
  return result;
}

/**
 * When each employee can work in a period: the shifts at the location in a week with a shift, the opening hours in a
 * week without one (PILOT-B6). Without a plan of shifts, everyone works the opening hours.
 */
export function workWindows(input: { hours: Hours; zone: string; from: Date; to: Date; employeeIds: readonly string[]; plan?: ShiftPlan }): Map<string, Window[]> {
  const first = dateInZone(new Date(input.from.getTime() - DAY_MS), input.zone);
  const last = dateInZone(input.to, input.zone);
  const opening = openingWindows(input.hours, input.zone, first, last);
  const result = new Map<string, Window[]>();
  for (const employeeId of input.employeeIds) {
    const weeks = input.plan?.weeks.get(employeeId);
    const windows: Window[] = [];
    for (const [date, open] of opening) if (!weeks?.has(mondayOf(date))) windows.push(...open);
    for (const shift of input.plan?.windows.get(employeeId) ?? []) windows.push(shift);
    result.set(employeeId, joined(windows));
  }
  return result;
}

/**
 * The free starts in a period, earliest first, at most `limit`. A start before `earliest` (now, or the start of the
 * period) is left out. Each start lists the employees who can work for the whole duration and are not busy. With
 * `choose`, a start keeps only who it chooses, and a start it refuses is left out.
 */
export function freeSlots(input: {
  hours: Hours;
  zone: string;
  from: Date;
  to: Date;
  earliest: Date;
  durationMinutes: number;
  employeeIds: readonly string[];
  busy: readonly Busy[];
  limit: number;
  plan?: ShiftPlan;
  choose?: (free: string[], startsAt: Date) => { employeeIds: string[]; team: string[] } | null;
}): FreeSlot[] {
  const { zone, durationMinutes, employeeIds, limit } = input;
  const busy = busyIndex(input.busy);
  const earliest = Math.max(input.from.getTime(), input.earliest.getTime());
  const windows = workWindows({ hours: input.hours, zone, from: input.from, to: input.to, employeeIds, plan: input.plan });
  const slots: FreeSlot[] = [];
  const last = dateInZone(input.to, zone);
  // Every quarter hour of the wall clock of each day: a shift can start where the opening hours do not.
  for (let date = dateInZone(new Date(earliest), zone); date <= last && slots.length < limit; date = nextDate(date)) {
    for (let minutes = 0; minutes < MINUTES_PER_DAY && slots.length < limit; minutes += SLOT_STEP_MINUTES) {
      const startsAt = instantOf(date, minutes, zone);
      if (!exists(startsAt, date, minutes, zone)) continue;
      if (startsAt.getTime() < earliest || startsAt.getTime() >= input.to.getTime()) continue;
      const endsAt = new Date(startsAt.getTime() + durationMinutes * MINUTE_MS);
      const free = employeeIds.filter((employeeId) => covers(windows.get(employeeId), startsAt.getTime(), endsAt.getTime()) && !isBusy(busy, employeeId, startsAt.getTime(), endsAt.getTime()));
      if (free.length === 0) continue;
      const chosen = input.choose ? input.choose(free, startsAt) : { employeeIds: free, team: [] };
      if (chosen) slots.push({ startsAt, endsAt, ...chosen });
    }
  }
  return slots;
}
