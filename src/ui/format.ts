import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { MINUTES_PER_HOUR } from "@/modules/catalog/rules";
import { t } from "./messages";
import { MINUTE_MS } from "@/platform/time/units";

// Money and durations as people read and type them. Money is an integer in cents; the product has only currencies
// with two decimals. See "Database" in docs/milestones/README.md#decisions-for-all-stories.

const CENTS_DIGITS = 2;
const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** Cents of an amount that a person typed, such as "1,234.5" → "123450". Null if it is not an amount. */
export function parseMoney(text: string): string | null {
  const value = text.trim().replaceAll(",", "");
  if (!AMOUNT.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(CENTS_DIGITS, "0")).toString();
}

/** Cents as the text of an amount field, such as "14000" → "140.00". */
export function moneyText(cents: string | bigint): string {
  const digits = BigInt(cents).toString().padStart(CENTS_DIGITS + 1, "0");
  return `${digits.slice(0, -CENTS_DIGITS)}.${digits.slice(-CENTS_DIGITS)}`;
}

/** Cents with the currency, such as "$140.00". */
export function formatMoney(cents: string | bigint, currency: string, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(moneyText(cents)));
}

/** The symbol of a currency, such as "$" for USD, for the start of an amount field. */
export function currencySymbol(currency: string, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).formatToParts(0).find((part) => part.type === "currency")?.value ?? currency;
}

/** Minutes as hours and minutes, such as 90 → "1 h 30 min". */
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const rest = minutes % MINUTES_PER_HOUR;
  if (hours === 0) return t("common.minutes", { minutes: rest });
  return rest === 0 ? t("common.hours", { hours }) : t("common.hoursMinutes", { hours, minutes: rest });
}

const DAY: Intl.DateTimeFormatOptions = { month: "long", day: "numeric" };
const DATE: Intl.DateTimeFormatOptions = { year: "numeric", month: "long", day: "numeric" };
const MOMENT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
const MOMENT_WITH_YEAR: Intl.DateTimeFormatOptions = { ...MOMENT, year: "numeric" };
const YEAR: Intl.DateTimeFormatOptions = { year: "numeric" };
const SHORT_DATE: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
const formatters = new Map<string, Intl.DateTimeFormat>();

/** One formatter per language, zone and form: making one is slow, and a list formats a date per cell (#156). */
function dateFormatter(locale: string, timeZone: string, form: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${timeZone}|${JSON.stringify(form)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...form, timeZone });
    formatters.set(key, formatter);
  }
  return formatter;
}

/** Whether a moment falls in the current year of the zone: only then can a date leave its year out. */
function thisYear(value: string, timeZone: string, locale: string, now: number): boolean {
  const year = dateFormatter(locale, timeZone, YEAR);
  return year.format(new Date(value)) === year.format(new Date(now));
}

/**
 * A day such as "June 19", in the time zone of the company, so server and browser give the same text. A day of another
 * year keeps its year, "January 8, 2027": without it a due date next January reads as one in the past.
 */
export function formatDay(value: string, timeZone: string, locale = "en-US", now: number = Date.now()): string {
  return dateFormatter(locale, timeZone, thisYear(value, timeZone, locale, now) ? DAY : DATE).format(new Date(value));
}

/** A date with its year, such as "June 19, 2026", for documents such as invoices, in the time zone of the company. */
export function formatDate(value: string, timeZone: string, locale = "en-US"): string {
  return dateFormatter(locale, timeZone, DATE).format(new Date(value));
}

/**
 * A calendar day without a time, such as the day a payment came or a hire date ("2026-12-19"), as "December 19, 2026". It is read at
 * noon UTC, so no time zone moves it to the day before.
 */
export function formatCalendarDate(date: string, locale = "en-US"): string {
  return dateFormatter(locale, "UTC", DATE).format(new Date(`${date.slice(0, 10)}T12:00:00Z`));
}

/** A calendar day in a few letters, such as "Dec 14", for the labels of a chart. Read at noon UTC, as formatCalendarDate. */
export function formatShortCalendarDate(date: string, locale = "en-US"): string {
  return dateFormatter(locale, "UTC", SHORT_DATE).format(new Date(`${date.slice(0, 10)}T12:00:00Z`));
}

/** The day of the week of a calendar day: "Mon", or with `long` "Monday, December 14". Read at noon UTC. */
export function formatWeekday(date: string, form: "short" | "long" = "short", locale = "en-US"): string {
  const options: Intl.DateTimeFormatOptions = form === "long" ? { weekday: "long", month: "long", day: "numeric" } : { weekday: "short" };
  return dateFormatter(locale, "UTC", options).format(new Date(`${date.slice(0, 10)}T12:00:00Z`));
}

/** A moment such as "Jun 12, 10:00", in the time zone of the company. One of another year keeps it: "Jan 8, 2027, 10:00". */
export function formatMoment(value: string, timeZone: string, locale = "en-US", now: number = Date.now()): string {
  return dateFormatter(locale, timeZone, thisYear(value, timeZone, locale, now) ? MOMENT : MOMENT_WITH_YEAR).format(new Date(value));
}

const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };

/** The time of a moment such as "12:04", in the time zone of the company. */
export function formatClock(value: string, timeZone: string, locale = "en-US"): string {
  return dateFormatter(locale, timeZone, CLOCK).format(new Date(value));
}

const MINUTES_PER_DAY = 1440;

/** How long ago something happened, in its largest whole unit, such as "3 h" or "2 d". Under a minute is "now". */
export function formatAge(value: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / MINUTE_MS));
  if (minutes < 1) return t("common.ageNow");
  if (minutes < MINUTES_PER_HOUR) return t("common.minutes", { minutes });
  if (minutes < MINUTES_PER_DAY) return t("common.hours", { hours: Math.floor(minutes / MINUTES_PER_HOUR) });
  return t("common.days", { days: Math.floor(minutes / MINUTES_PER_DAY) });
}

/** An address on one line, such as "12 Pine St, Apt 4, Seattle, WA 98101". */
export function formatAddress(address: { line1: string; line2?: string | null; city: string; region?: string | null; postalCode?: string | null }): string {
  const regionAndCode = [address.region, address.postalCode].filter(Boolean).join(" ");
  return [address.line1, address.line2, address.city, regionAndCode].filter(Boolean).join(", ");
}

/** The country of a phone shown without a country code: the product serves US companies first. */
const PHONE_DISPLAY_COUNTRY: CountryCode = "US";

/**
 * A phone as people read it: "(206) 555-0100" for a US number, "+44 20 7183 8750" for another country, and as it was
 * typed when it cannot be read. The stored value stays as it is (#240).
 */
export function formatPhone(value: string, country: CountryCode = PHONE_DISPLAY_COUNTRY): string {
  const phone = parsePhoneNumberFromString(value.trim(), country);
  if (!phone || !phone.isPossible()) return value;
  return phone.country === country ? phone.formatNational() : phone.formatInternational();
}

/** The text of a contact of a customer: a phone formatted, any other kind as it is. */
export function contactText(contact: { kind: string; value: string }): string {
  return contact.kind === "PHONE" ? formatPhone(contact.value) : contact.value;
}
