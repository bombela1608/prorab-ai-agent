import en from "../messages/en.json";
import es from "../messages/es.json";

// Texts of the chat. In the pilot everything that customers see is also in Spanish (docs/milestones/README.md).

export type Locale = "en" | "es";
export type TextKey = keyof typeof en;

const TEXTS: Record<Locale, Record<TextKey, string>> = { en, es };

/** The locale of the chat from a language tag such as `es-MX`. English when it is not Spanish. */
export function localeOf(language: string | null | undefined): Locale {
  return language?.toLowerCase().startsWith("es") ? "es" : "en";
}

/** The text of a key in the locale, with `{name}` replaced by the values. */
export function text(locale: Locale, key: TextKey, values: Record<string, string | number> = {}): string {
  return TEXTS[locale][key].replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

/** Formats an amount of the API, such as `{ amount: "14000", currency: "USD" }` in cents. */
export function money(locale: Locale, value: { amount: string; currency: string }): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: value.currency }).format(Number(value.amount) / 100);
}

/** Formats a time for the visitor, in the time zone of the company when one is given. */
export function dateTime(locale: Locale, iso: string, timeZone?: string, options: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }): string {
  return new Intl.DateTimeFormat(locale, { ...options, ...(timeZone ? { timeZone } : {}) }).format(new Date(iso));
}
