import { COUNTRIES } from "@/modules/company/lists";

// Choices of countries and time zones for forms, with names from the browser.

/** The countries of the product, by their English name. */
export function countryOptions() {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  return COUNTRIES.map((code) => ({ value: code, label: names.of(code) ?? code })).sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * The time zones of the browser's list, plus the given zones, such as the browser's own or the saved one.
 * The list leaves out UTC, which many computers use.
 */
export function timeZoneOptions(...own: string[]) {
  const zones = Intl.supportedValuesOf("timeZone");
  const extra = [...new Set(own.filter((zone) => zone && !zones.includes(zone)))];
  return [...extra, ...zones].map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }));
}
