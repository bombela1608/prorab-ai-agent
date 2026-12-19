import { dateInZone } from "@/platform/time/zones";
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
