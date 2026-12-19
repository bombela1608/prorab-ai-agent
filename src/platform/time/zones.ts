// Local dates and times of a time zone, with Intl only. Times are stored in UTC; pages show them in the zone of the
// location. See "Database" in docs/milestones/README.md#decisions-for-all-stories.

const MS_PER_MINUTE = 60_000;

const partsFormat = new Map<string, Intl.DateTimeFormat>();

function formatOf(zone: string): Intl.DateTimeFormat {
  let format = partsFormat.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    partsFormat.set(zone, format);
  }
  return format;
}

/** The wall clock of a zone at an instant, as the fields of a date. */
function wallClock(instant: Date, zone: string) {
  const parts = Object.fromEntries(formatOf(zone).formatToParts(instant).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

/** Minutes the zone is ahead of UTC at an instant. */
function offsetMinutes(instant: Date, zone: string): number {
  const clock = wallClock(instant, zone);
  const asUtc = Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute, clock.second);
  return Math.round((asUtc - instant.getTime()) / MS_PER_MINUTE);
}

/** The local date "YYYY-MM-DD" of an instant in a zone. */
export function dateInZone(instant: Date, zone: string): string {
  const { year, month, day } = wallClock(instant, zone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const MS_PER_DAY = 86_400_000;

/**
 * The instant of a local date and time "HH:MM" in a zone. A time that exists twice, when the clock goes back, is the
 * earlier one. A time the clock skips, when it goes forward, moves forward by the skipped length, as 02:30 becomes 03:30.
 */
export function zonedToUtc(date: string, time: string, zone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // The offsets a day before and a day after cover both sides of a clock change.
  const before = offsetMinutes(new Date(guess - MS_PER_DAY), zone);
  const after = offsetMinutes(new Date(guess + MS_PER_DAY), zone);
  const candidates = [...new Set([before, after])].map((offset) => guess - offset * MS_PER_MINUTE).sort((a, b) => a - b);
  const reads = (instant: number) => {
    const clock = wallClock(new Date(instant), zone);
    return clock.year === year && clock.month === month && clock.day === day && clock.hour === hour && clock.minute === minute;
  };
  return new Date(candidates.find(reads) ?? guess - before * MS_PER_MINUTE);
}

/** The local day of an instant in a zone, from its start to the start of the next day. */
export function dayInZone(instant: Date, zone: string): { date: string; from: Date; to: Date } {
  const date = dateInZone(instant, zone);
  const next = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1)).toISOString().slice(0, 10);
  return { date, from: zonedToUtc(date, "00:00", zone), to: zonedToUtc(next, "00:00", zone) };
}

/**
 * Is the text a day of the calendar, YYYY-MM-DD? A Date rolls 2027-02-31 into March and cannot hold a month 13 at all,
 * so the day must come back as it went in.
 */
export function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}
