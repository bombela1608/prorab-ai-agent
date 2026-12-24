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
