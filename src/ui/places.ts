import { useSyncExternalStore } from "react";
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

const noChanges = () => () => {};

/**
 * True once the page runs in the browser. Lists from Intl differ between the server and the browser, so a field shows
 * only its current value until then; otherwise the page would not match when React takes it over.
 */
export function useInBrowser(): boolean {
  return useSyncExternalStore(noChanges, () => true, () => false);
}

/** The options of a field from Intl, or only the current value before the page runs in the browser. */
export function browserOptions(inBrowser: boolean, all: () => { value: string; label: string }[], current: string) {
  return inBrowser ? all() : [{ value: current, label: current.replaceAll("_", " ") }];
}
