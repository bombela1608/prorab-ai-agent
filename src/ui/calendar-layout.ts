import { openIntervalsOn } from "@/modules/company/business-hours";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";

// Where things go in the calendar: minutes of the local day, lanes of overlapping visits, closed hours and days.
// Positions use the wall clock of the location, so a day when the clock changes still shows 09:00 at 09:00.

/** A visit moves in steps of this many minutes, by mouse and by keyboard. See MVP-F7. */
export const STEP_MINUTES = 15;
export const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 1440;
/** The hours shown when the location has no opening hours on the shown days and no visits. */
export const DEFAULT_HOURS = { from: 8 * MINUTES_PER_HOUR, to: 18 * MINUTES_PER_HOUR };
const DAYS_PER_WEEK = 7;
type Weekday = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";

export interface Interval {
  from: string;
  to: string;
}

/** Opening hours of a location as MVP-B3 saves them: per weekday, and exceptions on dates. */
export interface BusinessHours {
  weekly: Partial<Record<Weekday, Interval[]>>;
  exceptions?: { date: string; name?: string | null; hours: Interval[] }[];
}

/** "HH:MM" of minutes since midnight. */
export function timeOfMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / MINUTES_PER_HOUR)).padStart(2, "0")}:${String(minutes % MINUTES_PER_HOUR).padStart(2, "0")}`;
}

/** The date "YYYY-MM-DD" some days after another. */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** The Monday of the week of a date. */
export function weekStart(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return addDays(date, -((weekday + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK));
}

/** The seven dates of the week of a date, from Monday. */
export function weekDates(date: string): string[] {
  const first = weekStart(date);
  return Array.from({ length: DAYS_PER_WEEK }, (_, index) => addDays(first, index));
}

/** True for a date "YYYY-MM-DD" that exists. */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/** The instants where the local dates start and end, for a query of the visits of these dates. */
export function periodOf(dates: string[], zone: string): { from: string; to: string } {
  return { from: zonedToUtcOrThrow(dates[0], "00:00", zone).toISOString(), to: zonedToUtcOrThrow(addDays(dates.at(-1)!, 1), "00:00", zone).toISOString() };
}

const clockFormats = new Map<string, Intl.DateTimeFormat>();
/** Results of minutesInDay. A day of 200 visits asks for each of them several times, and Intl is slow. */
const knownMinutes = new Map<string, number>();
/** Enough for several weeks of visits; past it the cache starts again. */
const KNOWN_MINUTES_MAX = 20_000;

/** Minutes since the local midnight of `date`: 0 for an instant before that day, 1440 for one after it. */
export function minutesInDay(instant: string, date: string, zone: string): number {
  const key = `${instant}|${date}|${zone}`;
  const known = knownMinutes.get(key);
  if (known !== undefined) return known;
  if (knownMinutes.size >= KNOWN_MINUTES_MAX) knownMinutes.clear();
  const minutes = wallMinutes(instant, date, zone);
  knownMinutes.set(key, minutes);
  return minutes;
}

function wallMinutes(instant: string, date: string, zone: string): number {
  const local = dateInZone(new Date(instant), zone);
  if (local < date) return 0;
  if (local > date) return MINUTES_PER_DAY;
  let format = clockFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
    clockFormats.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
  return Number(parts.hour) * MINUTES_PER_HOUR + Number(parts.minute);
}

/** The instant of minutes since the local midnight of `date`. */
export function instantOf(date: string, minutes: number, zone: string): string {
  const day = Math.floor(minutes / MINUTES_PER_DAY);
  return zonedToUtcOrThrow(addDays(date, day), timeOfMinutes(minutes - day * MINUTES_PER_DAY), zone).toISOString();
}

/** Minutes rounded to the nearest step. */
export function snap(minutes: number): number {
  return Math.round(minutes / STEP_MINUTES) * STEP_MINUTES;
}

/** The opening hours of a date, in minutes: the exception of the date, else those of its weekday. */
export function openHours(hours: BusinessHours, date: string): { from: number; to: number }[] {
  return openIntervalsOn(hours as Parameters<typeof openIntervalsOn>[0], date);
}

/** The closed parts of a date between `from` and `to` minutes: the gaps around and between the opening hours. */
export function closedHours(hours: BusinessHours, date: string, range: { from: number; to: number }): { from: number; to: number }[] {
  const open = openHours(hours, date).sort((a, b) => a.from - b.from);
  const closed: { from: number; to: number }[] = [];
  let cursor = range.from;
  for (const interval of open) {
    if (interval.from > cursor) closed.push({ from: cursor, to: Math.min(interval.from, range.to) });
    cursor = Math.max(cursor, interval.to);
  }
  if (cursor < range.to) closed.push({ from: cursor, to: range.to });
  return closed.filter((part) => part.to > part.from);
}

/**
 * The hours the grid shows for some dates: from the earliest opening to the latest closing, widened to whole hours
 * and to every visit of those dates. Without opening hours and visits, DEFAULT_HOURS. The grid is in `zone`; the
 * opening hours are in `hoursZone`, the zone of their location, which may be another one (#562).
 */
export function shownHours(
  hours: BusinessHours,
  dates: string[],
  visits: { startsAt: string; endsAt: string }[],
  zone: string,
  hoursZone: string = zone,
): { from: number; to: number } {
  const inGrid = (date: string, minutes: number) => (hoursZone === zone ? minutes : minutesInDay(instantOf(date, minutes, hoursZone), date, zone));
  const edges = dates.flatMap((date) => openHours(hours, date).map((edge) => ({ from: inGrid(date, edge.from), to: inGrid(date, edge.to) })));
  for (const visit of visits) {
    for (const date of dates) {
      const from = minutesInDay(visit.startsAt, date, zone);
      const to = minutesInDay(visit.endsAt, date, zone);
      if (to > from && from < MINUTES_PER_DAY && to > 0) edges.push({ from, to });
    }
  }
  if (edges.length === 0) return DEFAULT_HOURS;
  const from = Math.min(...edges.map((edge) => edge.from));
  const to = Math.max(...edges.map((edge) => edge.to));
  return { from: Math.floor(from / MINUTES_PER_HOUR) * MINUTES_PER_HOUR, to: Math.min(MINUTES_PER_DAY, Math.ceil(to / MINUTES_PER_HOUR) * MINUTES_PER_HOUR) };
}

/** True if two spans of time share a moment. Touching ends do not overlap. */
export function overlaps(a: { startsAt: string; endsAt: string }, b: { startsAt: string; endsAt: string }): boolean {
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
}

/**
 * Lanes of overlapping visits in one column, so they stand side by side: each visit gets the first free lane, and all
 * visits of a group that overlaps share the number of lanes of that group.
 */
export function lanesOf<T extends { id: string; startsAt: string; endsAt: string }>(visits: T[]): Map<string, { lane: number; lanes: number }> {
  const sorted = [...visits].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || b.endsAt.localeCompare(a.endsAt) || a.id.localeCompare(b.id));
  const result = new Map<string, { lane: number; lanes: number }>();
  let group: { id: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;
  const close = () => {
    const lanes = laneEnds.length;
    for (const entry of group) result.set(entry.id, { lane: entry.lane, lanes });
    group = [];
    laneEnds = [];
  };
  for (const visit of sorted) {
    const start = Date.parse(visit.startsAt);
    const end = Date.parse(visit.endsAt);
    if (start >= groupEnd) close();
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    if (lane === -1) lane = laneEnds.push(end) - 1;
    else laneEnds[lane] = end;
    group.push({ id: visit.id, lane });
    groupEnd = Math.max(groupEnd, end);
  }
  close();
  return result;
}
