import type { ShiftCellFragment, ShiftsWeekQuery } from "@/generated/graphql/staff";
import { addDays, weekDates, weekStart } from "@/ui/calendar-layout";
import { dateInZone, isCalendarDate, zonedToUtc } from "@/platform/time/zones";

// The week of the shifts page (PILOT-F8.1, #452): which week, the cells of each employee, the times of a new shift, and
// what "Copy last week" copies. Without "use client", so the page on the server reads the same names.

export type ShiftRow = ShiftCellFragment;
export type TimeOffEntry = ShiftsWeekQuery["timeOff"][number];

/** The Monday of the week shown, YYYY-MM-DD, in the address. */
export const WEEK_PARAM = "week";
/** The location whose shifts a new shift goes to, in the address. */
export const LOCATION_PARAM = "location";
/** The page in the menu, which also says who opens it: the office plans visits with it, HR plans the shifts (F8 "Decided"). */
export const SHIFTS_PATH = "/team/shifts";
/** Adding, changing and deleting shifts. The others read the week. */
export const SHIFT_MANAGE = "shift.manage";
/**
 * The times a new shift starts with when the employee has no shift this week to copy them from: a common working day.
 * The person changes them in the same form.
 */
export const DEFAULT_SHIFT = { from: "08:00", to: "16:00" } as const;
/** How many names the note about employees without shifts lists before "and N more". */
export const NAMES_SHOWN = 3;

/** The Monday of the week in the address, or of the week of today. */
export function weekOf(value: string | null | undefined, today: string): string {
  return weekStart(value && isCalendarDate(value) ? value : today);
}

/** The instants of a week in a zone, from Monday 00:00 to the next Monday 00:00. */
export function weekPeriod(monday: string, zone: string): { from: string; to: string } {
  return { from: zonedToUtc(monday, "00:00", zone)!.toISOString(), to: zonedToUtc(addDays(monday, 7), "00:00", zone)!.toISOString() };
}

const HOUR_CLOCK: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", hourCycle: "h23" };

/** The clock of an instant as the wireframe writes it: "8" for 08:00, "8:30" for 08:30. */
export function shortClock(instant: string, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { ...HOUR_CLOCK, timeZone: zone }).formatToParts(new Date(instant));
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return minute === "00" ? String(hour) : `${hour}:${minute}`;
}

/** A shift as the cell shows it, such as "8–16". */
export function shiftText(shift: { startsAt: string; endsAt: string }, zone: string): string {
  return `${shortClock(shift.startsAt, zone)}–${shortClock(shift.endsAt, zone)}`;
}

/** "HH:MM" of an instant in a zone, for the time fields. */
export function clockOf(instant: string, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone }).formatToParts(new Date(instant));
  return `${parts.find((part) => part.type === "hour")?.value ?? "00"}:${parts.find((part) => part.type === "minute")?.value ?? "00"}`;
}

/** A shift on a day from one clock to another; an end at or before the start is on the next day, as a night shift. */
export function spanOn(day: string, from: string, to: string, zone: string): { startsAt: string; endsAt: string } | null {
  const startsAt = zonedToUtc(day, from, zone);
  const endsAt = zonedToUtc(to <= from ? addDays(day, 1) : day, to, zone);
  return startsAt && endsAt ? { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() } : null;
}

/** True if time off of the employee covers any part of the day. */
export function awayOn(timeOff: readonly TimeOffEntry[], employeeId: string, day: string, zone: string): TimeOffEntry | null {
  const from = zonedToUtc(day, "00:00", zone)!.getTime();
  const to = zonedToUtc(addDays(day, 1), "00:00", zone)!.getTime();
  return timeOff.find((entry) => entry.employee.id === employeeId && Date.parse(entry.startsAt) < to && from < Date.parse(entry.endsAt)) ?? null;
}

export interface WeekCell {
  day: string;
  shifts: ShiftRow[];
  timeOff: TimeOffEntry | null;
}

export interface WeekRow {
  employee: { id: string; fullName: string };
  cells: WeekCell[];
  /** False if the employee has no shift this week: the opening hours count for them. */
  planned: boolean;
}

/** One row per employee with a cell per day: the shifts that start that day, and time off on it. */
export function weekRows(employees: readonly { id: string; fullName: string }[], shifts: readonly ShiftRow[], timeOff: readonly TimeOffEntry[], monday: string, zone: string): WeekRow[] {
  const days = weekDates(monday);
  return employees.map((employee) => {
    const own = shifts.filter((shift) => shift.employee.id === employee.id);
    const cells = days.map((day) => ({
      day,
      shifts: own.filter((shift) => dateInZone(new Date(shift.startsAt), zone) === day).sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
      timeOff: awayOn(timeOff, employee.id, day, zone),
    }));
    return { employee, cells, planned: own.length > 0 };
  });
}

/** The times a new shift of the employee starts with: those of their last shift this week, or DEFAULT_SHIFT. */
export function suggestedTimes(row: WeekRow | undefined, zone: string): { from: string; to: string } {
  const last = row?.cells.flatMap((cell) => cell.shifts).at(-1);
  return last ? { from: clockOf(last.startsAt, zone), to: clockOf(last.endsAt, zone) } : { ...DEFAULT_SHIFT };
}

export interface CopyItem {
  employee: { id: string; fullName: string };
  day: string;
  locationId: string;
  startsAt: string;
  endsAt: string;
}

export interface CopyPlan {
  copy: CopyItem[];
  /** Days with time off, which are not copied. */
  away: CopyItem[];
  /** Shifts that are planned already at that time, so a second copy changes nothing. */
  planned: CopyItem[];
}

/**
 * What "Copy last week" does: each shift of last week moves 7 days, at the same clocks. A day with time off of the
 * employee is skipped, and so is a shift that overlaps one planned this week.
 */
export function copyPlan(lastWeek: readonly ShiftRow[], thisWeek: readonly ShiftRow[], timeOff: readonly TimeOffEntry[], zone: string): CopyPlan {
  const plan: CopyPlan = { copy: [], away: [], planned: [] };
  for (const shift of [...lastWeek].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.employee.fullName.localeCompare(b.employee.fullName))) {
    const day = addDays(dateInZone(new Date(shift.startsAt), zone), 7);
    const span = spanOn(day, clockOf(shift.startsAt, zone), clockOf(shift.endsAt, zone), zone);
    if (!span) continue;
    const item = { employee: shift.employee, day, locationId: shift.location.id, ...span };
    const from = Date.parse(span.startsAt);
    const to = Date.parse(span.endsAt);
    if (awayOn(timeOff, shift.employee.id, day, zone)) plan.away.push(item);
    else if (thisWeek.some((other) => other.employee.id === shift.employee.id && Date.parse(other.startsAt) < to && from < Date.parse(other.endsAt))) plan.planned.push(item);
    else plan.copy.push(item);
  }
  return plan;
}

/** The address of the shifts page for a week and a location; this week and the first location stay out of it. */
export function shiftsHref(slug: string, state: { week: string | null; location: string | null }): string {
  const query = new URLSearchParams();
  if (state.week) query.set(WEEK_PARAM, state.week);
  if (state.location) query.set(LOCATION_PARAM, state.location);
  const text = query.toString();
  return `/t/${encodeURIComponent(slug)}${SHIFTS_PATH}${text ? `?${text}` : ""}`;
}

/** The names of the employees without shifts, as the note lists them: the first few, then "and N more". */
export function namesText(names: readonly string[], more: (shown: string, count: number) => string): string {
  const shown = names.slice(0, NAMES_SHOWN).join(", ");
  return names.length > NAMES_SHOWN ? more(shown, names.length - NAMES_SHOWN) : shown;
}
