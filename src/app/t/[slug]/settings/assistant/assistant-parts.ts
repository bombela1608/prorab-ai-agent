import { hoursForForm, type BusinessHours } from "@/modules/company/business-hours";
import { HOURS_MODES, isTone, TONES, type OperatingHours, type Tone } from "@/modules/ai/rules";

// The values of the form of /settings/assistant (PILOT-F3.2), and the hours that a save sends. Without "use client", so
// the page and its tests can import them.

export type HoursMode = (typeof HOURS_MODES)[number];

export interface AssistantValues {
  name: string;
  tone: Tone;
  mode: HoursMode;
  /** The own hours. Kept while another mode is chosen, so switching back does not lose them. */
  hours: BusinessHours;
  instructions: string;
}

/** The agent as the page reads it. `operatingHours` is the JSON of the API. */
export interface AgentFields {
  name: string;
  tone: string;
  operatingHours: unknown;
  instructions: string | null;
}

const WORKDAY = [{ from: "09:00", to: "17:00" }];

/** The own hours that the form suggests first: Monday to Friday from 9 to 17. */
export const SUGGESTED_HOURS: BusinessHours = { weekly: { mon: WORKDAY, tue: WORKDAY, wed: WORKDAY, thu: WORKDAY, fri: WORKDAY, sat: [], sun: [] }, exceptions: [] };

const DEFAULT_TONE: Tone = "friendly";

function modeOf(value: unknown): HoursMode {
  const mode = (value as { mode?: unknown } | null)?.mode;
  return (HOURS_MODES as readonly unknown[]).includes(mode) ? (mode as HoursMode) : "always";
}

/** The values of the form for a saved agent. An unknown tone or hours shape shows the default, so the form can save. */
export function assistantValues(agent: AgentFields): AssistantValues {
  const mode = modeOf(agent.operatingHours);
  const own = mode === "own" ? (agent.operatingHours as { hours?: unknown }).hours : null;
  return {
    name: agent.name,
    tone: isTone(agent.tone) ? agent.tone : DEFAULT_TONE,
    mode,
    hours: own ? hoursForForm(own) : SUGGESTED_HOURS,
    instructions: agent.instructions ?? "",
  };
}

/** The hours that a save sends: the own hours only in the mode "own". */
export function operatingHoursOf(values: Pick<AssistantValues, "mode" | "hours">): OperatingHours {
  return values.mode === "own" ? { mode: "own", hours: values.hours } : { mode: values.mode };
}

export { HOURS_MODES, TONES };

// The list before AI is switched on (PILOT-F3.4): what AI needs to answer well. AI can be switched on without it.

/** What the page read for the list. Null for a part the person may not read; that part is left out of the list. */
export interface ReadinessFacts {
  /** The active services, with their price and where the work happens. */
  services: { name: string; priced: boolean; place: "CUSTOMER" | "LOCATION" | null }[] | null;
  /** True if a location of the company is open on some day of the week. */
  openingHours: boolean | null;
  /** The documents for customers that AI can read. */
  documents: number | null;
}

export type ReadinessKey = "prices" | "places" | "hours" | "knowledge";

export interface ReadinessItem {
  key: ReadinessKey;
  done: boolean;
  /** Values for the text of the item, such as the names of services without a price. */
  values: Record<string, string | number>;
}

/** Names of services without a price that the list shows; the rest are counted. */
export const UNPRICED_NAMES_SHOWN = 3;

/**
 * The items of the list, in the order of the story: services with prices, where each service happens, opening hours,
 * and one document or instructions. A service has a place from its creation, so "places" is done with the first
 * service and shows the counts to check.
 */
export function readinessOf(facts: ReadinessFacts, instructions: string | null): ReadinessItem[] {
  const items: ReadinessItem[] = [];
  if (facts.services) {
    const unpriced = facts.services.filter((service) => !service.priced).map((service) => service.name);
    const hasServices = facts.services.length > 0;
    items.push({
      key: "prices",
      done: hasServices && unpriced.length === 0,
      values: { count: unpriced.length, names: unpriced.slice(0, UNPRICED_NAMES_SHOWN).join(", "), more: Math.max(0, unpriced.length - UNPRICED_NAMES_SHOWN) },
    });
    items.push({
      key: "places",
      done: hasServices,
      values: {
        customer: facts.services.filter((service) => service.place === "CUSTOMER").length,
        location: facts.services.filter((service) => service.place === "LOCATION").length,
      },
    });
  }
  if (facts.openingHours !== null) items.push({ key: "hours", done: facts.openingHours, values: {} });
  const written = Boolean(instructions?.trim());
  if (facts.documents !== null || written) items.push({ key: "knowledge", done: written || (facts.documents ?? 0) > 0, values: {} });
  return items;
}

/** True if a business week has an open interval on some day. */
export function hasOpenDay(hours: unknown): boolean {
  const weekly = (hours as { weekly?: Record<string, unknown[]> } | null)?.weekly ?? {};
  return Object.values(weekly).some((day) => Array.isArray(day) && day.length > 0);
}
