import { dateInZone } from "@/platform/time/zones";
import { lanesOf, minutesInDay, shownHours, type BusinessHours } from "@/ui/calendar-layout";
import { formatMoment } from "@/ui/format";

// The list of today's visits on the start page.

/** Visits the start page loads; past this it says that the calendar shows the rest. */
export const TODAY_VISITS_MAX = 50;

const clocks = new Map<string, Intl.DateTimeFormat>();

/**
 * The time of a visit of a local date: hours, such as "09:00–10:30", with the day for a start or end on another date,
 * such as "Dec 14, 22:00–02:00". An end at midnight still belongs to the day it ends.
 */
export function visitTime(visit: { startsAt: string; endsAt: string }, date: string, zone: string): string {
  let clock = clocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    clocks.set(zone, clock);
  }
  const part = (instant: string, onDate: boolean) => (onDate ? clock.format(new Date(instant)) : formatMoment(instant, zone));
  const lastMoment = new Date(Date.parse(visit.endsAt) - 1);
  return `${part(visit.startsAt, dateInZone(new Date(visit.startsAt), zone) === date)}–${part(visit.endsAt, dateInZone(lastMoment, zone) === date)}`;
}

// The view By crew of the Today block (PILOT-F7.D14, #524): one lane per employee with a visit today, and one for
// visits with no one yet.

/** A lane of the view By crew: an employee, or null for visits with no one yet. */
export interface CrewLane<T> {
  employee: { id: string; fullName: string } | null;
  /** Each visit with its row in the lane: visits of one employee that overlap stand in rows next to each other. */
  visits: { visit: T; row: number }[];
  rows: number;
}

/**
 * The lanes of today's visits: employees by name, then the lane of visits with no one yet. A visit with two employees
 * is in both lanes. A bar is at least `shortestMinutes` wide, so a short visit and the next one take two rows.
 */
export function crewLanes<T extends { id: string; startsAt: string; endsAt: string; assignees: { id: string; fullName: string }[] }>(visits: T[], shortestMinutes = 0): CrewLane<T>[] {
  const byEmployee = new Map<string, { employee: { id: string; fullName: string }; visits: T[] }>();
  const unassigned: T[] = [];
  for (const visit of visits) {
    if (visit.assignees.length === 0) unassigned.push(visit);
    for (const employee of visit.assignees) {
      const lane = byEmployee.get(employee.id) ?? { employee: { id: employee.id, fullName: employee.fullName }, visits: [] };
      lane.visits.push(visit);
      byEmployee.set(employee.id, lane);
    }
  }
  const lane = (employee: { id: string; fullName: string } | null, own: T[]): CrewLane<T> => {
    const rows = lanesOf(own.map((visit) => ({ id: visit.id, startsAt: visit.startsAt, endsAt: shownEnd(visit, shortestMinutes) })));
    const placed = [...own].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id)).map((visit) => ({ visit, row: rows.get(visit.id)?.lane ?? 0 }));
    return { employee, visits: placed, rows: Math.max(1, ...placed.map((entry) => entry.row + 1)) };
  };
  const lanes = [...byEmployee.values()]
    .sort((a, b) => a.employee.fullName.localeCompare(b.employee.fullName) || a.employee.id.localeCompare(b.employee.id))
    .map((entry) => lane(entry.employee, entry.visits));
  if (unassigned.length > 0) lanes.push(lane(null, unassigned));
  return lanes;
}

/** A share of the time line that a bar takes at least, so it is a target of 24 px and more at 1280 px (docs/ui). */
export const SHORTEST_BAR_SHARE = 0.05;

const MINUTE_MS = 60_000;

/** The end of a visit as its bar shows it: at least `shortestMinutes` after its start. */
function shownEnd(visit: { startsAt: string; endsAt: string }, shortestMinutes: number): string {
  const least = Date.parse(visit.startsAt) + shortestMinutes * MINUTE_MS;
  return Date.parse(visit.endsAt) >= least ? visit.endsAt : new Date(least).toISOString();
}

/** Where a visit stands on the time line from `range.from` to `range.to` minutes, in percent of its width. */
export function barPlace(visit: { startsAt: string; endsAt: string }, date: string, zone: string, range: { from: number; to: number }, shortestMinutes = 0): { left: number; width: number } {
  const span = range.to - range.from;
  const from = Math.max(range.from, minutesInDay(visit.startsAt, date, zone));
  const to = Math.min(range.to, Math.max(minutesInDay(visit.endsAt, date, zone), from + shortestMinutes));
  return { left: ((from - range.from) / span) * 100, width: (Math.max(0, to - from) / span) * 100 };
}

/**
 * The hours of the time line of By crew in the zone of the company: those of each location of the visits, together,
 * each read in the zone of its location (PILOT-F7.D14, #562).
 */
export function lineOf(
  visits: readonly { startsAt: string; endsAt: string; location: { id: string; timeZone: string; businessHours: unknown } }[],
  date: string,
  zone: string,
): { from: number; to: number } {
  const locations = new Map(visits.map((visit) => [visit.location.id, visit.location]));
  const ranges = [...locations.values()].map((location) => shownHours(location.businessHours as BusinessHours, [date], [...visits], zone, location.timeZone));
  return { from: Math.min(...ranges.map((range) => range.from)), to: Math.max(...ranges.map((range) => range.to)) };
}
