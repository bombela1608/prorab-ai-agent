import { addMessage } from "@/modules/conversations";
import { AI_RUN_REQUESTED, WEB } from "@/modules/conversations/rules";
import type { CommandScope } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { CONVERSATION, mustTransition } from "@/platform/transitions";
import type { LanguageModel } from "../model";
import { companyModels } from "../model/company";
import { ANSWER_TIME_MS, CUSTOMER_AUDIENCE, HISTORY_MESSAGES, PROMPT_VERSION, SUMMARY_CHARS, SUMMARY_MESSAGE_CHARS } from "../rules";
import { runLoop, type LoopResult } from "./loop";
import { historyOf, instructionsOf } from "./prompt";
import { sentencesOf } from "./sentences";
import { aiContext, READ_TOOLS, type ToolScope } from "./tools";
import { clockText, localNow } from "./time";
import { checkAnswer, cleanText } from "../checks";
import { platformUrl } from "@/platform/hosts";

// The answer of AI in a conversation (PILOT-B3.3), in the worker, job group `ai`. A customer message or a takeover
// raises `conversation.ai_turn`; a run answers one turn, and saves nothing once the turn is no longer current.

/** The status in which AI answers. */
const AI_ACTIVE = "ai_active";

/**
 * Why a run handed over, as a reason of `handoff.reason`: an answer that did not end within 6 steps and 30 seconds is
 * one AI is not sure of; a model that gave no answer is a failure of the provider.
 */
export const HANDOFF_REASONS = { limit: "low_confidence", model_failed: "provider_failure" } as const;

/** A sentence that fails a check stops the answer; AI was not sure of its facts (PILOT-B3.4). */
export const CHECK_HANDOFF_REASON = "low_confidence";

/** Hosts whose links an answer may show: ours, and those of the websites of the company's widget. */
export function allowedHosts(origins: readonly string[]): string[] {
  const hosts = [platformUrl().hostname];
  for (const origin of origins) {
    try {
      hosts.push(new URL(origin).hostname.replace(/^www\./, ""));
    } catch {
      // A stored origin is checked when it is saved; one that does not read is left out.
    }
  }
  return hosts;
}

/** Messages read for the history: the last ones whole, and enough older ones for the summary. */
const HISTORY_READ = HISTORY_MESSAGES + Math.ceil(SUMMARY_CHARS / SUMMARY_MESSAGE_CHARS) * 2;

export interface AnswerOptions {
  /** The model; by default the one of AI_MODEL, and none for a copy of the demo company (companyModels). */
  model?: LanguageModel | null;
  /** The clock, for tests. */
  clock?: () => number;
  /** Called after each sentence is saved, with its number from 0; tests take over here. */
  afterSentence?: (index: number) => Promise<void>;
}

/** What `ai_run` stores of a run. */
type Outcome = "replied" | "handed_off" | "cancelled" | "failed";

/** Is the turn still the one of the run, and does AI still have the conversation? */
async function current(tx: Transaction, conversationId: string, turn: number, lock: boolean): Promise<boolean> {
  return (await turnState(tx, conversationId, turn, lock)) !== "gone";
}

/** Whether the turn is current, and if so whether a sentence of it was shown already (`ai_shown_turn`). */
async function turnState(tx: Transaction, conversationId: string, turn: number, lock: boolean): Promise<"gone" | "fresh" | "shown"> {
  type Row = { status: string; ai_turn: number; ai_shown_turn: number | null };
  const rows = lock
    ? await tx.$queryRaw<Row[]>`select status, ai_turn, ai_shown_turn from conversation where id = ${conversationId}::uuid for update`
    : await tx.$queryRaw<Row[]>`select status, ai_turn, ai_shown_turn from conversation where id = ${conversationId}::uuid`;
  const row = rows[0];
  if (row?.status !== AI_ACTIVE || row.ai_turn !== turn) return "gone";
  return row.ai_shown_turn === turn ? "shown" : "fresh";
}

/**
 * Answers the turn of a conversation. Reads the conversation, its assistant and its last messages; runs the loop of
 * the model and its tools; then saves each sentence in its own transaction, which locks the conversation and checks the
 * turn first: a takeover or a new message waits for the sentence being saved, and no later sentence follows. The last
 * transaction saves the run, its tool calls and its passages, and sends `ai_replied`, or `handoff_required` after the
 * limit of 6 steps and 30 seconds or a failed model. A run whose turn is gone stores `cancelled` and shows nothing.
 * Cost: one transaction of five reads before; per step one call of the model, the tools and one read of the turn; one
 * transaction per sentence; the last with the run, its tool calls, its passages and the transition.
 */
export async function answerConversation(event: DomainEvent, options: AnswerOptions = {}): Promise<void> {
  const { tenantId } = event;
  const conversationId = event.entity.id;
  const turn = Number(event.data.turn);
  const clock = options.clock ?? Date.now;
  const started = clock();
  const now = new Date(started);

  const setting = await withTenant(tenantId, async (tx) => {
    const state = await turnState(tx, conversationId, turn, false);
    if (state === "gone") return null;
    const agent = await tx.aiAgent.findFirst({ where: { audience: CUSTOMER_AUDIENCE }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    if (!agent) return null;
    const company = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { legalName: true, timeZone: true } });
    const channel = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { channel: { select: { allowedOrigins: true } } } });
    const messages = await tx.message.findMany({
      where: { conversationId, isInternal: false },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: HISTORY_READ,
      select: { authorType: true, body: true },
    });
    return { agent, company, origins: channel.channel?.allowedOrigins ?? [], messages: messages.reverse(), shown: state === "shown" };
  });
  if (!setting) return;
  const { agent, company, origins, messages, shown: shownBefore } = setting;
  const scope = (tx: Transaction): CommandScope => ({ tx, tenantId, actor: { type: "ai", id: agent.id }, requestId: event.id, now: new Date(clock()), can: () => true });
  const tools: ToolScope = { tenantId, context: aiContext(tenantId, agent.id, event.id, now), now, zone: company.timeZone };

  const clockNow = localNow(now, company.timeZone);
  const model = options.model === undefined ? (await companyModels(tenantId)).main : options.model;

  // A sentence of this turn was shown, so a run of it stopped after a part of its answer and the bus delivers the
  // request again: no second answer and no second call of the model. A person goes on from it (review of #614). It is
  // told by the turn, not by the order of the messages: a customer who writes while the answer appears gets an earlier
  // time than the sentence saved after it, and is answered as usual (review of #703).
  if (shownBefore) {
    await withTenant(tenantId, async (tx) => {
      if ((await turnState(tx, conversationId, turn, true)) !== "shown") return;
      const run: LoopResult = { ...REDELIVERED_RUN, model: model?.id ?? "" };
      await saveRun(tx, tenantId, agent.id, conversationId, run, "handed_off", clock() - started);
      await mustTransition(scope(tx), { workflow: CONVERSATION, id: conversationId }, "handoff_required", { values: { handoffReason: HANDOFF_REASONS.limit } });
    });
    return;
  }

  const loop: LoopResult = model
    ? await runLoop({
        model,
        instructions: instructionsOf({ name: company.legalName, timeZone: company.timeZone }, agent),
        tools: READ_TOOLS,
        messages: historyOf(messages),
        time: clockText(clockNow),
        scope: tools,
        deadline: started + ANSWER_TIME_MS,
        stillCurrent: () => withTenant(tenantId, (tx) => current(tx, conversationId, turn, false)),
        clock,
      })
    : { end: { kind: "model_failed", reason: "not_set" }, model: "", steps: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: [], citations: [] };

  const save = async (tx: Transaction, outcome: Outcome, error?: string) => saveRun(tx, tenantId, agent.id, conversationId, loop, outcome, clock() - started, error);
  /** Calls a person in place of the answer, or of the rest of it. */
  const handOver = (reason: string, error?: string) =>
    withTenant(tenantId, async (tx) => {
      if (!(await current(tx, conversationId, turn, true))) return save(tx, "cancelled");
      await save(tx, "handed_off", error);
      await mustTransition(scope(tx), { workflow: CONVERSATION, id: conversationId }, "handoff_required", { values: { handoffReason: reason } });
    });

  if (loop.end.kind !== "answer") {
    const end = loop.end;
    if (end.kind === "cancelled") await withTenant(tenantId, (tx) => save(tx, "cancelled"));
    else await handOver(HANDOFF_REASONS[end.kind]);
    return;
  }

  // The checks of PILOT-B3.4: the text is cleaned, then each sentence is checked before it is saved.
  const check = checkAnswer({
    toolCalls: loop.toolCalls,
    customerMessages: messages.filter((message) => message.authorType === "customer").map((message) => message.body),
    clock: clockText(clockNow),
  });
  const sentences = sentencesOf(cleanText(loop.end.text, allowedHosts(origins)));
  const whole = sentences.length === 0 ? ({ kind: "empty" } as const) : check.answer();
  if (whole) {
    await handOver(CHECK_HANDOFF_REASON, `check_${whole.kind}`);
    return;
  }
  for (const [index, sentence] of sentences.entries()) {
    const problem = check.sentence(sentence);
    if (problem) {
      await handOver(CHECK_HANDOFF_REASON, `check_${problem.kind}`);
      return;
    }
    const last = index === sentences.length - 1;
    const shown = await withTenant(tenantId, async (tx) => {
      if (!(await current(tx, conversationId, turn, true))) {
        await save(tx, "cancelled");
        return false;
      }
      await addMessage(scope(tx), { conversationId, authorType: "ai", authorId: agent.id, channel: WEB, body: sentence, deliveryState: "delivered" });
      // Under the lock of the conversation, with the sentence: a request of this turn delivered again finds it.
      await tx.conversation.update({ where: { id: conversationId }, data: { aiShownTurn: turn } });
      if (last) {
        await save(tx, "replied");
        await mustTransition(scope(tx), { workflow: CONVERSATION, id: conversationId }, "ai_replied");
      }
      return true;
    });
    if (!shown) return;
    await options.afterSentence?.(index);
  }
}

/** The run of a request delivered again after a part of its answer was shown: no call, no cost, error `redelivered`. The model id is set where it is used. */
const REDELIVERED_RUN: LoopResult = { end: { kind: "model_failed", reason: "redelivered" }, model: "", steps: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: [], citations: [] };

/** Stores the run, its tool calls and the passages it found. Cost: three inserts. */
async function saveRun(tx: Transaction, tenantId: string, agentId: string, conversationId: string | null, loop: LoopResult, outcome: Outcome, latencyMs: number, error?: string) {
  const runId = newId();
  await tx.aiRun.create({
    data: {
      id: runId,
      tenantId,
      aiAgentId: agentId,
      conversationId,
      model: loop.model,
      promptVersion: PROMPT_VERSION,
      outcome,
      inputTokens: loop.inputTokens,
      outputTokens: loop.outputTokens,
      costMicros: costMicrosOf(loop.costUsd),
      latencyMs,
      error: error ?? (loop.end.kind === "model_failed" ? loop.end.reason : null),
    },
  });
  if (loop.toolCalls.length > 0) {
    await tx.aiToolCall.createMany({
      data: loop.toolCalls.map((call) => ({
        id: newId(),
        tenantId,
        aiRunId: runId,
        position: call.position,
        tool: call.tool,
        arguments: call.arguments as object,
        ...(call.result ? { result: call.result as object } : {}),
        error: call.error,
      })),
    });
  }
  if (loop.citations.length > 0) {
    await tx.aiCitation.createMany({
      data: loop.citations.map(({ position, citation }) => ({
        id: newId(),
        tenantId,
        aiRunId: runId,
        chunkId: citation.chunkId,
        toolCallPosition: position,
        excerpt: citation.excerpt,
        score: citation.score,
      })),
    });
  }
  return runId;
}

/** `ai_run.cost_micros` counts millionths of a US dollar. */
const MICROS_PER_USD = 1_000_000;

/** The cost of a run as `ai_run.cost_micros` stores it. */
export const costMicrosOf = (costUsd: number) => BigInt(Math.round(costUsd * MICROS_PER_USD));

/** Adds the handler of answers to the event bus, in the job group `ai`. The worker calls it once. */
export function registerAiHandlers(bus: EventBus): void {
  bus.on(AI_RUN_REQUESTED, (event) => answerConversation(event), { group: "ai" });
}
