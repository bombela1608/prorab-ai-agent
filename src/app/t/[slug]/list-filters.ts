import { isCalendarDate } from "@/platform/time/zones";

// The choice of the dashboard that a list keeps when a number opens it (#433): the location and the days of the period.
// Each list also offers the location as a filter, so a person sees what it shows and can clear it.

/** The location of a list, by id. */
export const LOCATION_FILTER_PARAM = "location";
/** The first and last calendar day of a period, both included, in the time zone of the company. */
export const FROM_DAY_PARAM = "from";
export const TO_DAY_PARAM = "to";

type Query = Record<string, string | string[] | undefined>;

/** The location the address names, if it is one of `locations` (those the person may choose); otherwise null. */
export function locationFilterOf(query: Query, locations: readonly { id: string }[]): string | null {
  const value = query[LOCATION_FILTER_PARAM];
  return typeof value === "string" && locations.some((location) => location.id === value) ? value : null;
}

/** The days the address names, or null if they are missing, not dates, or end before they start. */
export function daysFilterOf(query: Query): { from: string; to: string } | null {
  const [from, to] = [query[FROM_DAY_PARAM], query[TO_DAY_PARAM]];
  if (typeof from !== "string" || typeof to !== "string" || !isCalendarDate(from) || !isCalendarDate(to) || from > to) return null;
  return { from, to };
}

/** A path with its query, leaving out empty values. */
export function withQuery(path: string, values: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
  return query ? `${path}?${query}` : path;
}
