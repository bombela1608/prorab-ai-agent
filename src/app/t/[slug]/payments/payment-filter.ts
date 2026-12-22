import { addDays, isCalendarDate, zonedToUtc } from "@/platform/time/zones";

// The list of payments that Revenue of the first screen opens (PILOT-F7.D25): the payments received on these days, at
// one location or all, as the dashboard counts them (RECEIVED_PAYMENT_STATUSES, the time a payment was recorded).

export const FROM_PARAM = "from";
export const TO_PARAM = "to";
export const LOCATION_PARAM = "location";

export const paymentsHref = (slug: string) => `/t/${encodeURIComponent(slug)}/payments`;

/** The address of the payments received on these days, at a location or all. */
export function receivedHref(slug: string, days: { from: string; to: string }, locationId: string | null): string {
  const location = locationId ? `&${LOCATION_PARAM}=${encodeURIComponent(locationId)}` : "";
  return `${paymentsHref(slug)}?${FROM_PARAM}=${days.from}&${TO_PARAM}=${days.to}${location}`;
}

export interface ReceivedChoice {
  from: string;
  to: string;
  /** The instants of the days in the company's zone, `to` excluded, as `payments(period:)` takes them. */
  period: { from: string; to: string };
  locationId: string | null;
}

/** The days and location the address names; null if it names none, or wrong days. */
export function receivedOf(query: Record<string, string | string[] | undefined>, zone: string): ReceivedChoice | null {
  const [from, to, location] = [query[FROM_PARAM], query[TO_PARAM], query[LOCATION_PARAM]];
  if (typeof from !== "string" || typeof to !== "string" || !isCalendarDate(from) || !isCalendarDate(to) || from > to) return null;
  const start = zonedToUtc(from, "00:00", zone);
  const end = zonedToUtc(addDays(to, 1), "00:00", zone);
  if (!start || !end) return null;
  return { from, to, period: { from: start.toISOString(), to: end.toISOString() }, locationId: typeof location === "string" && location ? location : null };
}
