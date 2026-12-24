import type { LanguageModel, ModelAnswer, ModelMessage, ModelRequest, ToolCall } from "../model";
import { FAKE_MODEL_ID } from "../model/fake";

// The fake model of the 50 conversations (PILOT-B3.7, #443): it plays the answers that a case file writes for each turn,
// as a good model would give them. A written answer may name what a tool gave earlier in the same request, because the
// fake cannot know ids, prices or free times in advance:
// - {{service:Window cleaning}}: the id of the service of that name in the last find_services result;
// - {{price:Window cleaning}}: its price, such as "120.00 USD";
// - {{r:find_times.times.0.startsAt}}: any value of the last result of a tool, by its path.
// A value that is not there stays as written, so the case fails where a model would have failed too.

/** One step of the model in a case file: text, calls of tools, or both. The ids of calls are made when missing. */
export interface ScriptedAnswer {
  text?: string;
  toolCalls?: { id?: string; name: string; arguments?: Record<string, unknown> }[];
}

type Json = unknown;

/** The last result of each tool in the messages that the model reads. */
function lastResults(messages: ModelMessage[]): Map<string, Json> {
  const results = new Map<string, Json>();
  for (const message of messages) {
    if (message.role !== "tool") continue;
    try {
      results.set(message.name, JSON.parse(message.result));
    } catch {
      results.set(message.name, message.result);
    }
  }
  return results;
}

function at(value: Json, path: string[]): Json {
  let current = value;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, Json>)[key];
  }
  return current;
}

const PLACEHOLDER = /\{\{(service|price|r):([^}]+)\}\}/g;

/** Puts the values of earlier tool results into a written text. */
export function fillIn(text: string, results: Map<string, Json>): string {
  return text.replace(PLACEHOLDER, (whole, kind: string, name: string) => {
    if (kind === "r") {
      const [tool, ...path] = name.split(".");
      const value = at(results.get(tool), path);
      return value === undefined || value === null || typeof value === "object" ? whole : String(value);
    }
    const services = at(results.get("find_services"), ["services"]);
    const service = Array.isArray(services) ? (services as Record<string, Json>[]).find((entry) => entry.name === name) : undefined;
    const value = service?.[kind === "service" ? "id" : "price"];
    return typeof value === "string" ? value : whole;
  });
}

/** Fills the placeholders in the arguments of a call, in every string, also inside arrays and objects. */
function fillArguments(value: Json, results: Map<string, Json>): Json {
  if (typeof value === "string") return fillIn(value, results);
  if (Array.isArray(value)) return value.map((entry) => fillArguments(entry, results));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, fillArguments(entry, results)]));
  return value;
}

export interface ScriptedModel extends LanguageModel {
  /** The written answers of the next turn, in order; answers left from the turn before are dropped. */
  play(answers: ScriptedAnswer[]): void;
}

/** A fake LanguageModel that answers from the script of a case. After the last written answer it gives empty text. */
export function createScriptedModel(): ScriptedModel {
  let queue: ScriptedAnswer[] = [];
  let calls = 0;
  return {
    id: FAKE_MODEL_ID,
    play(answers) {
      queue = [...answers];
    },
    async answer(request: ModelRequest): Promise<ModelAnswer> {
      const written = queue.shift() ?? { text: "" };
      const results = lastResults(request.messages);
      const toolCalls: ToolCall[] = (written.toolCalls ?? []).map((call) => {
        calls += 1;
        return { id: call.id || `call-${calls}`, name: call.name, arguments: fillArguments(call.arguments ?? {}, results) as Record<string, unknown> };
      });
      return { model: FAKE_MODEL_ID, text: fillIn(written.text ?? "", results), toolCalls, inputTokens: 0, outputTokens: 0, costUsd: null };
    },
  };
}
