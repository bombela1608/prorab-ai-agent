import type { Citation } from "@/modules/knowledge";
import { ModelUnavailableError, type LanguageModel, type ModelMessage, type ModelRequest, type ModelTool } from "../model";
import { ANSWER_STEPS_MAX, ANSWER_TOKENS_MAX } from "../rules";
import { runTool, type ToolScope } from "./tools";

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
  /** The model gave no answer. The fallback model of PILOT-B3.5 comes in here; until then a person answers. */
  | { kind: "model_failed"; reason: string }
  /** `stillCurrent` said no: a newer message or a person took the turn. Nothing of the run is shown. */
  | { kind: "cancelled" };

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
}

export interface LoopInput {
  model: LanguageModel;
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
  /** The clock, for tests. */
  clock?: () => number;
}

/**
 * Runs the loop of one answer. Cost: one call of the model per step, at most ANSWER_STEPS_MAX, and the costs of the
 * tools it calls; with `stillCurrent`, its cost once per step.
 */
export async function runLoop(input: LoopInput): Promise<LoopResult> {
  const clock = input.clock ?? Date.now;
  const messages: ModelMessage[] = [...input.messages];
  const result: LoopResult = { end: { kind: "limit" }, model: input.model.id, steps: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: [], citations: [] };
  while (result.steps < ANSWER_STEPS_MAX) {
    if (input.stillCurrent && !(await input.stillCurrent())) return { ...result, end: { kind: "cancelled" } };
    const left = input.deadline - clock();
    if (left <= 0) return result;
    const request: ModelRequest = { instructions: input.instructions, tools: input.tools, messages, time: input.time, maxOutputTokens: ANSWER_TOKENS_MAX };
    let answer;
    try {
      answer = await input.model.answer(request, { timeoutMs: left });
    } catch (error) {
      if (!(error instanceof ModelUnavailableError)) throw error;
      // A timeout at the deadline is the limit of the answer, not a failure of the model.
      if (error.reason === "timeout" && clock() >= input.deadline) return result;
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
      const { result: output, citations } = offered ? await runTool(input.scope, call.name, call.arguments) : { result: { error: `There is no tool ${call.name}.` }, citations: [] };
      const error = typeof output.error === "string" ? output.error : null;
      result.toolCalls.push({ position, tool: call.name, arguments: call.arguments, result: error ? null : output, error });
      for (const citation of citations ?? []) result.citations.push({ position, citation });
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, result: JSON.stringify(output) });
    }
  }
  return result;
}
