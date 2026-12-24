import { addMessage } from "@/modules/conversations";
import { PROPOSAL_KIND } from "@/modules/conversations/proposal";
import { AI_RUN_REQUESTED, WEB } from "@/modules/conversations/rules";
import type { CommandScope } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { withTenant } from "@/platform/tenancy";
import { CONVERSATION, mustTransition } from "@/platform/transitions";
import type { LanguageModel } from "../model";
import { companyModels } from "../model/company";
import { demoModelOf } from "../model/demo";
import { ANSWER_TIME_MS, CUSTOMER_AUDIENCE, MICROS_PER_USD, HISTORY_MESSAGES, PROMPT_VERSION, REPLAYED_CLOCK_MS, REPLAYED_COST_ERROR, SUMMARY_CHARS, SUMMARY_MESSAGE_CHARS } from "../rules";
import { runLoop, type LoopResult } from "./loop";
import { historyOf, instructionsOf } from "./prompt";
import { sentencesOf } from "./sentences";
import { aiContext, ACT_TOOLS, READ_TOOLS, type ToolScope } from "./tools";
import { aiOff, holdStepCost, OFF_REASONS, releaseCostHold } from "../availability";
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
  /** The fallback, with `model`; by default the one of AI_FALLBACK_MODEL. */
  fallback?: LanguageModel | null;
  /** The clock, for tests. */
  clock?: () => number;
  /** Called after each sentence is saved, with its number from 0; tests take over here. */
  afterSentence?: (index: number) => Promise<void>;
}

/** What `ai_run` stores of a run. */
type Outcome = "replied" | "handed_off" | "cancelled" | "failed";

/** The tools of an answer in a conversation: reading, and calling a person or saving a request (PILOT-B3.5). */
export const ANSWER_TOOLS = [...READ_TOOLS, ...ACT_TOOLS];

/**
 * The first model and the fallback of a run. A conversation that the fallback answered last stays with it, and the
 * first model becomes its fallback.
 */
export async function modelsFor(
  tenantId: string,
  options: { model?: LanguageModel | null; fallback?: LanguageModel | null },
  lastModel: string | null,
): Promise<[LanguageModel | null, LanguageModel | null]> {
  // A copy of the demo company has none (companyModels, PILOT-B11).
  const set = options.model === undefined ? await companyModels(tenantId) : { main: options.model, fallback: options.fallback ?? null };
  if (set.main && set.fallback && lastModel === set.fallback.id) return [set.fallback, set.main];
  return [set.main, set.fallback];
}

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
  // In the build of a copy of the demo company, AI answers with the script's answers at the time of the message, so
  // the copy reads as if AI answered then (PILOT-B11).
  const demo = options.model === undefined ? demoModelOf(tenantId) : null;
  const clock = options.clock ?? (demo ? () => event.occurredAt.getTime() : Date.now);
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
      where: { conversationId, isInternal: false, kind: "text" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: HISTORY_READ,
      select: { authorType: true, body: true },
    });
    // A conversation stays with the model that answered it last, unless that model fails (PILOT-B3, decided).
    const last = await tx.aiRun.findFirst({ where: { conversationId, outcome: { not: "cancelled" } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { model: true } });
    const off = await aiOff(tx, tenantId, now);
    return { agent, company, origins: channel.channel?.allowedOrigins ?? [], messages: messages.reverse(), lastModel: last?.model ?? null, off, shown: state === "shown" };
  });
  if (!setting) return;
  const { agent, company, origins, messages, lastModel, off, shown: shownBefore } = setting;
  const scope = (tx: Transaction): CommandScope => ({ tx, tenantId, actor: { type: "ai", id: agent.id }, requestId: event.id, now: new Date(clock()), can: () => true });
  const tools: ToolScope = { tenantId, context: aiContext(tenantId, agent.id, event.id, now), now, zone: company.timeZone, conversationId };

  const clockNow = localNow(now, company.timeZone);
  const [model, fallback] = await modelsFor(tenantId, options, lastModel);
  // A sentence of this turn was shown, so a run of it stopped after a part of its answer and the bus delivers the
  // request again: no second answer and no second call of the model. A person goes on from it (review of #614). It is
  // told by the turn, not by the order of the messages: a customer who writes while the answer appears gets an earlier
  // time than the sentence saved after it, and is answered as usual (review of #703).
  if (shownBefore) {
    await withTenant(tenantId, async (tx) => {
      // The run that stopped held the cost of its step; that hold goes now, so it does not count until it lapses.
      await releaseCostHold(tx, event.id);
      if ((await turnState(tx, conversationId, turn, true)) !== "shown") return;
      const run: LoopResult = { ...REDELIVERED_RUN, model: model?.id ?? "" };
      await saveRun(tx, tenantId, agent.id, conversationId, run, "handed_off", { latencyMs: clock() - started, at: new Date(clock()), demo: demo !== null });
      await mustTransition(scope(tx), { workflow: CONVERSATION, id: conversationId }, "handoff_required", { values: { handoffReason: HANDOFF_REASONS.limit } });
    });
    return;
  }

  // Switched off, outside its hours or above the daily cost, AI hands over without asking the model (PILOT-B3.5).
  const loop: LoopResult = model && !off
    ? await runLoop({
        model,
        fallback,
        instructions: instructionsOf({ name: company.legalName, timeZone: company.timeZone }, agent),
        tools: ANSWER_TOOLS,
        messages: historyOf(messages),
        time: clockText(clockNow),
        scope: tools,
        deadline: started + ANSWER_TIME_MS,
        stillCurrent: () => withTenant(tenantId, (tx) => current(tx, conversationId, turn, false)),
        // The daily cost is checked again before each call, with what the other runs hold (review of #686).
        // The hold is a guard against spending, so it takes the real clock, also in the build of a demo copy (#714).
        mayCall: () => withTenant(tenantId, (tx) => holdStepCost(tx, tenantId, event.id, new Date())),
        clock,
      })
    : { end: { kind: "model_failed", reason: off ?? "not_set" }, model: "", steps: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: [], citations: [], person: null, proposal: null };

  const save = async (tx: Transaction, outcome: Outcome, error?: string) => {
    await releaseCostHold(tx, event.id);
    return saveRun(tx, tenantId, agent.id, conversationId, loop, outcome, { latencyMs: clock() - started, at: new Date(clock()), demo: demo !== null }, error);
  };
  const person = loop.person;
  /** The handoff: the reason and summary of `request_person` if the model asked, else the reason of the run's end. */
  const handingOver = async (tx: Transaction, reason: string, error?: string) => {
    await save(tx, "handed_off", error);
    const values = { handoffReason: person && reason === CHECK_HANDOFF_REASON ? person.reason : reason, ...(person ? { handoffSummary: person.summary } : {}) };
    await mustTransition(scope(tx), { workflow: CONVERSATION, id: conversationId }, "handoff_required", { values });
  };
  /** Calls a person in place of the answer, or of the rest of it. */
  const handOver = (reason: string, error?: string) =>
    withTenant(tenantId, async (tx) => {
      if (!(await current(tx, conversationId, turn, true))) return save(tx, "cancelled");
      await handingOver(tx, reason, error);
    });

  if (loop.end.kind !== "answer") {
    const end = loop.end;
    if (end.kind === "cancelled") await withTenant(tenantId, (tx) => save(tx, "cancelled"));
    else if (off) await handOver(OFF_REASONS[off], off);
    else if (end.kind === "cost_limit") await handOver(OFF_REASONS.cost_limit, end.kind);
    else await handOver(end.kind === "limit" && person ? person.reason : HANDOFF_REASONS[end.kind]);
    return;
  }

  // The checks of PILOT-B3.4: the text is cleaned, then each sentence is checked before it is saved.
  const check = checkAnswer({
    toolCalls: loop.toolCalls,
    customerMessages: messages.filter((message) => message.authorType === "customer").map((message) => message.body),
    clock: clockText(clockNow),
  });
  const sentences = sentencesOf(cleanText(loop.end.text, allowedHosts(origins)));
  // After request_person an empty answer only hands over: the person answers.
  if (sentences.length === 0 && person) {
    await handOver(person.reason);
    return;
  }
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
      // The card of propose_booking comes after the whole answer, with its button (PILOT-B3.6).
      if (last && loop.proposal) {
        await addMessage(scope(tx), { conversationId, authorType: "ai", authorId: agent.id, channel: WEB, body: "", kind: PROPOSAL_KIND, data: loop.proposal, deliveryState: "delivered" });
      }
      if (last && person) await handingOver(tx, person.reason);
      else if (last) {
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
const REDELIVERED_RUN: LoopResult = { end: { kind: "model_failed", reason: "redelivered" }, model: "", steps: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: [], citations: [], person: null, proposal: null };

/** Stores the run, its tool calls and the passages it found. Cost: three inserts. */
async function saveRun(tx: Transaction, tenantId: string, agentId: string, conversationId: string | null, loop: LoopResult, outcome: Outcome, time: { latencyMs: number; at: Date; demo: boolean }, error?: string) {
  const { latencyMs, at } = time;
  const costMicros = costMicrosOf(loop.costUsd);
  // The run is saved at the time of its clock, for the timeline of a demo copy. A replayed clock puts its cost on
  // another day, which today's limit never counts, so only the written model of a demo build, whose cost is not real
  // money, may cost on one (review of #726).
  if (!time.demo && costMicros > BigInt(0) && Math.abs(at.getTime() - Date.now()) > REPLAYED_CLOCK_MS) {
    // An error, so the hold of the run, which stays until it lapses, is seen (review of #726).
    log.error(REPLAYED_COST_ERROR, { tenantId, conversationId, costMicros: String(costMicros), at: at.toISOString() });
    throw new Error(REPLAYED_COST_ERROR);
  }
  const runId = newId();
  await tx.aiRun.create({
    data: {
      id: runId,
      createdAt: at,
      tenantId,
      aiAgentId: agentId,
      conversationId,
      model: loop.model,
      promptVersion: PROMPT_VERSION,
      outcome,
      inputTokens: loop.inputTokens,
      outputTokens: loop.outputTokens,
      costMicros,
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

/** The cost of a run as `ai_run.cost_micros` stores it. */
export const costMicrosOf = (costUsd: number) => BigInt(Math.round(costUsd * MICROS_PER_USD));

/** Adds the handler of answers to the event bus, in the job group `ai`. The worker calls it once. */
export function registerAiHandlers(bus: EventBus): void {
  bus.on(AI_RUN_REQUESTED, (event) => answerConversation(event), { group: "ai" });
}
