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

// The run of an answer (PILOT-B3.3).

/** Steps of one answer: each is one answer of the model. Then a person is called (PILOT-B3, decided). */
export const ANSWER_STEPS_MAX = 6;
/** Time of one answer, from its start to its last sentence. Then a person is called (PILOT-B3, decided). */
export const ANSWER_TIME_MS = 30_000;
/** Messages of the conversation that the model reads whole; the older ones come as a summary (PILOT-B3, decided). */
export const HISTORY_MESSAGES = 20;
/** The longest part of one older message in the summary: the start says what the customer wanted. */
export const SUMMARY_MESSAGE_CHARS = 200;
/** The longest summary of the older messages, so the request stays small however long the conversation is. */
export const SUMMARY_CHARS = 1_000;
/** The longest answer of one step, in tokens: a few sentences of a chat, or the calls of tools. */
export const ANSWER_TOKENS_MAX = 600;
/**
 * The version of the rules that the run gives the model, stored in `ai_run.prompt_version`. Raise it when the text of
 * the rules or of a tool changes, so results of runs can be compared by version.
 */
export const PROMPT_VERSION = "b3.6-1";

/** Times offered online start at the earliest this many hours from now (PILOT-B3, booking). */
export const ONLINE_EARLIEST_HOURS = 2;
/** Times offered online start at the latest this many days from now (PILOT-B3, booking). */
export const ONLINE_LATEST_DAYS = 60;
/** Days that one search of `find_times` covers: two weeks give a choice and keep the search short. */
export const FIND_TIMES_DAYS_MAX = 14;
/** Free times that `find_times` gives: enough to offer a few, few enough for the model to read. */
export const FIND_TIMES_RESULTS = 10;
/** Services that `find_services` gives at most. */
export const FIND_SERVICES_RESULTS = 30;

// Handover, fallback and cost (PILOT-B3.5).

/** `ai_run.cost_micros` counts millionths of a US dollar. */
export const MICROS_PER_USD = 1_000_000;
/**
 * The first model may take this long for one step before the fallback answers it (PILOT-B3, decided): a chat that
 * waits longer looks broken, and the fallback still has the rest of the 30 seconds.
 */
export const FALLBACK_AFTER_MS = 10_000;
/**
 * The cost held for one call of the model before it is made, in US dollars (review of #686). A step of an open model
 * reads a few thousand tokens and writes at most ANSWER_TOKENS_MAX, which costs well below a cent; two cents leave room
 * for a dearer model. A call that times out before the fallback answers counts this too, because the provider may
 * still bill it and reports nothing.
 */
export const STEP_COST_HOLD_USD = 0.02;
/** A hold older than this counts no more: its run has ended long ago, as when its worker stopped. */
export const COST_HOLD_LIFE_MS = 2 * ANSWER_TIME_MS;
/**
 * A run whose clock is further than this from the real one runs on a replayed clock, as in the build of a demo copy. It
 * saves its cost on another day, which today's limit never counts, so only the written model of a demo build, whose
 * cost is not real money, may cost on one (review of #726).
 */
export const REPLAYED_CLOCK_MS = COST_HOLD_LIFE_MS;
export const REPLAYED_COST_ERROR = "Only the build of a demo copy may save a cost on a replayed clock.";
/**
 * The longest summary of `request_person`. The model writes it from text of the customer, so it can carry words meant to
 * mislead staff; short, it stays a few sentences, and the inbox shows it as plain text labelled as written by AI
 * (review of #686).
 */
export const HANDOFF_SUMMARY_MAX = 500;
/** The reasons with which the model hands over through `request_person` (PILOT-B3: asked, a complaint, unsure). */
export const PERSON_REASONS = ["requested", "complaint", "low_confidence"] as const;

// Booking in the chat (PILOT-B3.6).

/**
 * Times that the chats of one company hold at once (PILOT-B3, decided). Above it a card is shown without a hold, and
 * the confirmation checks the time again: strangers cannot block the calendar.
 */
export const CHAT_HOLDS_PER_COMPANY = 5;
