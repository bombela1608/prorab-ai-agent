import { MESSAGE_MAX, WEB } from "@/modules/conversations/rules";
import type { ProposalCard } from "@/modules/conversations/proposal";
import type { RequestContext } from "@/platform/context";
import type { UserError } from "@/platform/errors";
import { isUuid, newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import type { LanguageModel } from "../model";
import { agentChanges, ANSWER_TIME_MS, PROMPT_VERSION, type AgentInput } from "../rules";
import { checkAnswer, cleanText } from "../checks";
import { holdStepCost, overCostLimit, OFF_REASONS, releaseCostHold } from "../availability";
import { allowedHosts, ANSWER_TOOLS, CHECK_HANDOFF_REASON, costMicrosOf, HANDOFF_REASONS, modelsFor } from "./answer";
import { runLoop } from "./loop";
import { historyOf, instructionsOf, type HistoryMessage } from "./prompt";
import { sentencesOf } from "./sentences";
import { clockText, localNow } from "./time";
import { aiContext } from "./tools";

// aiAgentTry (PILOT-B3): the test chat of the settings. It answers with the unsaved settings of the form, reads real
// services, prices and free times, books nothing and stores only its cost, as an `ai_run` without a conversation.

/** The reason of a test answer without a model: AI_MODEL is not set, and conversations go to people. */
export const NO_MODEL = "ai_unavailable";

export interface TryInput {
  id: string;
  input: AgentInput;
  messages: { fromCustomer: boolean; body: string }[];
}

export interface TryAnswer {
  body: string;
  /** The card of a booking, as AiTryProposal. */
  proposal: Record<string, unknown> | null;
  handoffReason: string | null;
  citations: { documentTitle: string; excerpt: string; score: number }[];
}

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const notFound: UserError = { code: "NOT_FOUND", message: "No assistant has this id.", field: ["id"] };

/**
 * Answers the last message of the test chat with the settings of the form over the stored ones. The messages must end
 * with one of the customer. Cost: one transaction of four reads and the sum of today's cost; the loop with its model calls and tools, without a
 * transaction open; one transaction with the insert of the run.
 */
export async function tryAgent(context: RequestContext, args: TryInput, options: { model?: LanguageModel | null; fallback?: LanguageModel | null; clock?: () => number } = {}): Promise<{ aiTry: TryAnswer | null; errors: UserError[] }> {
  if (!isUuid(args.id)) return { aiTry: null, errors: [notFound] };
  const changes = agentChanges(args.input);
  if (!changes.ok) return { aiTry: null, errors: changes.errors.map(({ field, reason, message }) => invalid(["input", field], message, reason)) };
  const messages = args.messages.map((message) => ({ ...message, body: message.body.trim() }));
  const errors: UserError[] = [];
  messages.forEach((message, index) => {
    if (!message.body) errors.push(invalid(["messages", String(index), "body"], "Write the message.", "required"));
    else if (message.body.length > MESSAGE_MAX) errors.push(invalid(["messages", String(index), "body"], "The message is too long.", "too_long"));
  });
  if (!messages.at(-1)?.fromCustomer) errors.push(invalid(["messages"], "The last message must be one of the customer.", "customer_last"));
  if (errors.length > 0) return { aiTry: null, errors };

  const clock = options.clock ?? Date.now;
  const started = clock();
  const now = new Date(started);
  const setting = await withTenant(context.tenantId, async (tx) => {
    const agent = await tx.aiAgent.findUnique({ where: { id: args.id } });
    if (!agent) return null;
    const company = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { legalName: true, timeZone: true } });
    const widgets = await tx.channelAccount.findMany({ where: { kind: WEB, active: true }, select: { allowedOrigins: true } });
    // The cost of the real day, whatever the clock of the run (review of #726).
    const spent = await overCostLimit(tx, context.tenantId, new Date());
    return { agent: { ...agent, ...changes.changes }, company, origins: widgets.flatMap((widget) => widget.allowedOrigins), spent };
  });
  if (!setting) return { aiTry: null, errors: [notFound] };
  const { agent, company, origins, spent } = setting;
  const clockNow = localNow(now, company.timeZone);

  const [model, fallback] = await modelsFor(context.tenantId, options, null);
  if (!model) return { aiTry: { body: "", proposal: null, handoffReason: NO_MODEL, citations: [] }, errors: [] };
  // The test chat costs as a conversation does, so it stops at the daily cost too. Its hours and switch do not count:
  // the owner tries the assistant before switching it on.
  if (spent) return { aiTry: { body: "", proposal: null, handoffReason: OFF_REASONS.cost_limit, citations: [] }, errors: [] };
  // The test chat holds its cost like a conversation; one hold per try.
  const holdId = newId();
  const history: HistoryMessage[] = messages.map((message) => ({ authorType: message.fromCustomer ? "customer" : "ai", body: message.body }));
  const loop = await runLoop({
    model,
    fallback,
    instructions: instructionsOf({ name: company.legalName, timeZone: company.timeZone }, agent),
    tools: ANSWER_TOOLS,
    messages: historyOf(history),
    time: clockText(clockNow),
    scope: { tenantId: context.tenantId, context: aiContext(context.tenantId, agent.id, context.requestId, now), now, zone: company.timeZone, conversationId: null },
    deadline: started + ANSWER_TIME_MS,
    // The hold takes the real clock, not the clock of the run (#714).
    mayCall: () => withTenant(context.tenantId, (tx) => holdStepCost(tx, context.tenantId, holdId, new Date())),
    clock,
  });
  // The same checks as in a conversation (PILOT-B3.4): the answer stops before the first sentence that fails.
  const sentences: string[] = [];
  let problem: string | null = null;
  if (loop.end.kind === "answer") {
    const check = checkAnswer({ toolCalls: loop.toolCalls, customerMessages: messages.filter((message) => message.fromCustomer).map((message) => message.body), clock: clockText(clockNow) });
    const all = sentencesOf(cleanText(loop.end.text, allowedHosts(origins)));
    const whole = all.length === 0 ? "empty" : check.answer()?.kind;
    if (whole) problem = whole;
    else {
      for (const sentence of all) {
        const found = check.sentence(sentence);
        if (found) {
          problem = found.kind;
          break;
        }
        sentences.push(sentence);
      }
    }
  }
  const answered = loop.end.kind === "answer" && problem === null && !loop.person;
  await withTenant(context.tenantId, async (tx) => {
    await releaseCostHold(tx, holdId);
    await tx.aiRun.create({
      data: {
        id: newId(),
        tenantId: context.tenantId,
        aiAgentId: agent.id,
        conversationId: null,
        model: loop.model,
        promptVersion: PROMPT_VERSION,
        outcome: answered ? "replied" : "handed_off",
        inputTokens: loop.inputTokens,
        outputTokens: loop.outputTokens,
        costMicros: costMicrosOf(loop.costUsd),
        latencyMs: clock() - started,
        error: problem ? `check_${problem}` : loop.end.kind === "model_failed" ? loop.end.reason : loop.end.kind === "cost_limit" ? loop.end.kind : null,
      },
    });
  });
  return {
    aiTry: {
      body: sentences.join(" "),
      // The card that the customer would see, without a hold: the test chat books nothing (PILOT-B3.6).
      proposal: loop.end.kind === "answer" && problem === null && loop.proposal ? tryProposal(loop.proposal) : null,
      handoffReason: loop.person ? loop.person.reason : problem ? CHECK_HANDOFF_REASON : loop.end.kind === "limit" || loop.end.kind === "model_failed" ? HANDOFF_REASONS[loop.end.kind] : loop.end.kind === "cost_limit" ? OFF_REASONS.cost_limit : null,
      citations: loop.citations.map(({ citation }) => ({ documentTitle: citation.documentTitle, excerpt: citation.excerpt, score: citation.score })),
    },
    errors: [],
  };
}

/** A card as AiTryProposal: an open card that would still ask for name and phone. */
function tryProposal(card: ProposalCard): Record<string, unknown> {
  return {
    id: newId(),
    action: "BOOK",
    state: "OPEN",
    services: card.services,
    startsAt: new Date(card.startsAt),
    timeZone: card.timeZone,
    address: card.address,
    price: { amount: BigInt(card.price.amount), currency: card.price.currency },
    missing: ["NAME", "PHONE"],
  };
}
