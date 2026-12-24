import type { Citation } from "@/modules/knowledge";
import { ModelUnavailableError, type LanguageModel, type ModelMessage, type ModelRequest, type ModelTool } from "../model";
import { ANSWER_STEPS_MAX, ANSWER_TOKENS_MAX, FALLBACK_AFTER_MS, STEP_COST_HOLD_USD } from "../rules";
import type { ProposalCard } from "@/modules/conversations/proposal";
import { runTool, type PersonRequest, type ToolScope } from "./tools";

// The loop of one answer (PILOT-B3.3): the model answers, the server runs the tools it asks for and gives the results
// back, until the model writes its text. At most ANSWER_STEPS_MAX steps before the deadline; then a person is called.

/** A tool that the model called, with its result, as `ai_tool_call` stores it. */
export interface ToolCallRecord {
  position: number;
  tool: string;
  arguments: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
}

/** How a loop ended. */
export type LoopEnd =
  /** The model wrote its answer. */
  | { kind: "answer"; text: string }
  /** Six steps or 30 seconds were used, or the model wrote nothing: a person answers. */
  | { kind: "limit" }
  /** Neither the model nor the fallback gave an answer: a person answers. */
  | { kind: "model_failed"; reason: string }
  /** `stillCurrent` said no: a newer message or a person took the turn. Nothing of the run is shown. */
  | { kind: "cancelled" }
  /** `mayCall` said no: the next call would go above the daily cost of the company. A person answers. */
  | { kind: "cost_limit" };

export interface LoopResult {
  end: LoopEnd;
  model: string;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  toolCalls: ToolCallRecord[];
  /** Passages that search_knowledge gave, with the position of its call. */
  citations: { position: number; citation: Citation }[];
  /** The model called `request_person`: the run hands over after its answer. The last call counts. */
  person: PersonRequest | null;
  /** The card of the last `propose_booking`, shown after the answer. */
  proposal: ProposalCard | null;
}

export interface LoopInput {
  model: LanguageModel;
  /** The other model: it answers when `model` gives no answer within FALLBACK_AFTER_MS or fails on the server. */
  fallback?: LanguageModel | null;
  instructions: string;
  tools: ModelTool[];
  messages: ModelMessage[];
  /** The time of now as the model reads it, after the messages (#685). */
  time: string;
  scope: ToolScope;
  /** The instant, in ms, at which the answer must be done. */
  deadline: number;
  /** Asked before each step: false stops the loop, as when the customer wrote again or a person took over. */
  stillCurrent?: () => Promise<boolean>;
  /** Asked before each call of the model, also the call of the fallback: false stops the loop at the daily cost. */
  mayCall?: () => Promise<boolean>;
  /** The clock, for tests. */
  clock?: () => number;
}

/** Failures after which the fallback answers (PILOT-B3, decided): a slow model and an error of its server. */
const FALLBACK_REASONS: ReadonlySet<string> = new Set(["timeout", "server"]);

/**
 * Runs the loop of one answer. With a fallback, the model has FALLBACK_AFTER_MS for each step; on a timeout or a server
 * error the fallback answers this step and the rest of the run. Cost: one call of the model per step, at most
 * ANSWER_STEPS_MAX, one more for a step that falls back, and the costs of the tools it calls; with `stillCurrent`, its
 * cost once per step, and with `mayCall` its cost once per call.
 */
export async function runLoop(input: LoopInput): Promise<LoopResult> {
  const clock = input.clock ?? Date.now;
  const messages: ModelMessage[] = [...input.messages];
  const result: LoopResult = { end: { kind: "limit" }, model: input.model.id, steps: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: [], citations: [], person: null, proposal: null };
  let model = input.model;
  let fallback = input.fallback ?? null;
  while (result.steps < ANSWER_STEPS_MAX) {
    if (input.stillCurrent && !(await input.stillCurrent())) return { ...result, end: { kind: "cancelled" } };
    const left = input.deadline - clock();
    if (left <= 0) return result;
    if (input.mayCall && !(await input.mayCall())) return { ...result, end: { kind: "cost_limit" } };
    const request: ModelRequest = { instructions: input.instructions, tools: input.tools, messages, time: input.time, maxOutputTokens: ANSWER_TOKENS_MAX };
    let answer;
    try {
      answer = await model.answer(request, { timeoutMs: fallback ? Math.min(left, FALLBACK_AFTER_MS) : left });
    } catch (error) {
      if (!(error instanceof ModelUnavailableError)) throw error;
      // The provider may bill a call that timed out and report nothing: it counts the cost held for a step.
      if (error.reason === "timeout") result.costUsd += STEP_COST_HOLD_USD;
      // A timeout at the deadline is the limit of the answer, not a failure of the model.
      if (error.reason === "timeout" && clock() >= input.deadline) return result;
      if (fallback && FALLBACK_REASONS.has(error.reason)) {
        // The same step again, with the fallback; the visitor sees no error. There is no way back within the run.
        model = fallback;
        fallback = null;
        continue;
      }
      return { ...result, end: { kind: "model_failed", reason: error.reason } };
    }
    result.steps += 1;
    result.model = answer.model;
    result.inputTokens += answer.inputTokens;
    result.outputTokens += answer.outputTokens;
    result.costUsd += answer.costUsd ?? 0;
    if (answer.toolCalls.length === 0) {
      const text = answer.text.trim();
      return { ...result, end: text ? { kind: "answer", text } : { kind: "limit" } };
    }
    messages.push({ role: "assistant", text: answer.text, toolCalls: answer.toolCalls });
    for (const call of answer.toolCalls) {
      const position = result.toolCalls.length;
      // Only the tools of this request run: a name the model invents is an error for it to read.
      const offered = input.tools.some((tool) => tool.name === call.name);
      const { result: output, citations, person, proposal } = offered ? await runTool(input.scope, call.name, call.arguments) : { result: { error: `There is no tool ${call.name}.` }, citations: [] };
      const error = typeof output.error === "string" ? output.error : null;
      result.toolCalls.push({ position, tool: call.name, arguments: call.arguments, result: error ? null : output, error });
      for (const citation of citations ?? []) result.citations.push({ position, citation });
      if (person) result.person = person;
      if (proposal) result.proposal = proposal;
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, result: JSON.stringify(output) });
    }
  }
  return result;
}
