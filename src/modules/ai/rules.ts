import { z } from "zod";
import { businessHoursSchema } from "@/modules/company/business-hours";

// Rules of the AI agent: PILOT-B3 in docs/milestones/pilot/backend.md and /settings/assistant in PILOT-F3.

/** The agent that every company gets, for its customers, switched off. Decided by team in owner's absence (#438). */
export const DEFAULT_AGENT_NAME = "Assistant";
export const CUSTOMER_AUDIENCE = "customer";

/** The tones of `ai_agent.tone`. */
export const TONES = ["neutral", "friendly", "formal"] as const;
export type Tone = (typeof TONES)[number];

/** Longest name of an agent. See "Texts" in docs/milestones/README.md#values. */
export const AGENT_NAME_MAX = 200;
/** Longest instructions of the owner, as in PILOT-F3. */
export const INSTRUCTIONS_MAX = 2000;

/**
 * When the agent answers: always, when the company is open, when it is closed, or in its own hours. Own hours have the
 * shape of the opening hours of a location. Decided by team in owner's absence (#438).
 */
export const HOURS_MODES = ["always", "open", "closed", "own"] as const;
export const ALWAYS: OperatingHours = { mode: "always" };

export const operatingHoursSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("always") }).strict(),
  z.object({ mode: z.literal("open") }).strict(),
  z.object({ mode: z.literal("closed") }).strict(),
  z.object({ mode: z.literal("own"), hours: businessHoursSchema }).strict(),
]);
export type OperatingHours = z.infer<typeof operatingHoursSchema>;

export const isTone = (value: string): value is Tone => (TONES as readonly string[]).includes(value);

/** What a save of the agent may change. An absent field stays as it is. */
export interface AgentInput {
  name?: string | null;
  enabled?: boolean | null;
  tone?: string | null;
  operatingHours?: unknown;
  instructions?: string | null;
}

export interface AgentChanges {
  name?: string;
  enabled?: boolean;
  tone?: Tone;
  operatingHours?: OperatingHours;
  /** Null removes them. */
  instructions?: string | null;
}

export interface AgentProblem {
  field: keyof AgentInput;
  reason: string;
  message: string;
}

/**
 * The changes of a save, or why it is refused. Names are trimmed and needed; tones are one of TONES; hours follow
 * `operatingHoursSchema`; empty instructions are removed. The server and the mock use the same rules.
 */
export function agentChanges(input: AgentInput): { ok: true; changes: AgentChanges } | { ok: false; errors: AgentProblem[] } {
  const errors: AgentProblem[] = [];
  const changes: AgentChanges = {};
  if (input.name != null) {
    const name = input.name.trim();
    if (!name) errors.push({ field: "name", reason: "required", message: "Enter the name." });
    else if (name.length > AGENT_NAME_MAX) errors.push({ field: "name", reason: "too_long", message: "The name is too long." });
    else changes.name = name;
  }
  if (input.enabled != null) changes.enabled = input.enabled;
  if (input.tone != null) {
    const tone = input.tone.trim().toLowerCase();
    if (isTone(tone)) changes.tone = tone;
    else errors.push({ field: "tone", reason: "invalid", message: `The tone is one of ${TONES.join(", ")}.` });
  }
  if (input.operatingHours != null) {
    const hours = operatingHoursSchema.safeParse(input.operatingHours);
    if (hours.success) changes.operatingHours = hours.data;
    else errors.push({ field: "operatingHours", reason: "invalid", message: "The hours are not valid." });
  }
  if (input.instructions !== undefined) {
    const instructions = input.instructions?.trim() || null;
    if (instructions && instructions.length > INSTRUCTIONS_MAX) {
      errors.push({ field: "instructions", reason: "too_long", message: `The instructions can be at most ${INSTRUCTIONS_MAX} characters.` });
    } else changes.instructions = instructions;
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, changes };
}
