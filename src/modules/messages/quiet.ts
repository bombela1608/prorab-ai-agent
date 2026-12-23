import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { QUIET_FROM, QUIET_UNTIL, REMINDER_LEAD_MINUTES } from "./rules";

// Quiet hours of PILOT-B8: an automatic message waits for the morning in the zone of the location that serves the
// customer. Local times go through zonedToUtc, so a day on which the clock changes counts right.

/** The first moment at or after `at` that is outside the quiet hours of the zone. */
export function afterQuietHours(at: Date, zone: string): Date {
  const date = dateInZone(at, zone);
  const morning = zonedToUtcOrThrow(date, QUIET_UNTIL, zone);
  if (at < morning) return morning;
  if (at >= zonedToUtcOrThrow(date, QUIET_FROM, zone)) return zonedToUtcOrThrow(addDays(date, 1), QUIET_UNTIL, zone);
  return at;
}

/**
 * When the reminder `hours` before a visit goes, or null: when that time has passed already, or when the quiet hours
 * push it closer than REMINDER_LEAD_MINUTES to the start.
 */
export function visitReminderAt(startsAt: Date, hours: number, zone: string, now: Date): Date | null {
  const planned = new Date(startsAt.getTime() - hours * HOUR_MS);
  if (planned < now) return null;
  const at = afterQuietHours(planned, zone);
  return at.getTime() > startsAt.getTime() - REMINDER_LEAD_MINUTES * MINUTE_MS ? null : at;
}
