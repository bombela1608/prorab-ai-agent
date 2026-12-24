import { dateInZone } from "@/platform/time/zones";

// Dates and times as the model and the customer read them: local to the company.

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const clockOf = (zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });

/** The time of now as the model reads it, in a message of the system after the conversation (#685). */
export function clockText(now: { date: string; weekday: string; time: string }): string {
  return `(Now it is ${now.weekday}, ${now.date}, ${now.time}.)`;
}

/** The date, weekday and time of an instant in a time zone, such as 2027-01-05, Tuesday, 09:30. */
export function localNow(instant: Date, zone: string): { date: string; weekday: string; time: string } {
  const date = dateInZone(instant, zone);
  return { date, weekday: WEEKDAY.format(new Date(`${date}T12:00:00Z`)), time: clockOf(zone).format(instant) };
}
