import { saveCatalogItem } from "@/modules/catalog/commands";
import { AI_CHECK_SLUG_PREFIX } from "@/modules/company/lists";
import { provisionCompany } from "@/modules/company/provision";
import { setUpCompany } from "@/modules/company/workspace";
import { saveWidget } from "@/modules/conversations/commands";
import { AI_RUN_REQUESTED } from "@/modules/conversations/rules";
import { receiveVisitorMessage, visitorContext } from "@/modules/conversations/visitor";
import { createUpload } from "@/modules/files/commands";
import { uploadKeyOf } from "@/modules/files/keys";
import { uploadKnowledge } from "@/modules/knowledge/commands";
import { staffAccess, staffContext } from "@/modules/team/access";
import { executeCommand, type Command } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { asSystem, withTenant } from "@/platform/tenancy";
import { saveAiAgent } from "../commands";
import type { LanguageModel } from "../model";
import { answerConversation } from "../run/answer";
import type { ConversationCase, Start, World } from "./cases";
import type { ScriptedModel } from "./scripted";

// Runs the conversations of PILOT-B3.7 (#443) through the real code: a company made as sign-up makes it, the visitor's
// messages through the chat command, and each answer through answerConversation with the model under test. Only the
// starting data is written as the owner would enter it, through the same commands as the pages.

/** Every day, all day: the office is open whenever the check runs, so the answers do not depend on the hour. */
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const OPEN_ALWAYS = { weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, exceptions: [] };
/** The address of the companies; the cases name no address of their own. */
const ADDRESS = { line1: "200 Main St", city: "Chicago", region: "IL", postalCode: "60601", country: "US" };
/** The origin of the chat widget of a check company. */
const WIDGET_ORIGIN = "https://www.example.com";
const MARKDOWN = "text/markdown";

/** A company of the check: its id, the founder's login, and the widget that visitors write to. */
export interface CheckCompany {
  id: string;
  userId: string;
  widgetId: string;
}

/** What one run of a case found. */
export interface CaseResult {
  passed: boolean;
  /** Why it failed, one line per difference. */
  problems: string[];
  /** The cost that the runs of the model stored, in US dollars. */
  costUsd: number;
  /** The time from the first message to the end of the last answer, in milliseconds. */
  ms: number;
  tools: string[];
  shown: string[];
  end: string;
}

/**
 * The model of each conversation, read by the handler of AI_RUN_REQUESTED. A check registers that handler once on its
 * bus, in place of the one of the worker, which would use AI_MODEL.
 */
const models = new Map<string, LanguageModel>();

/** Adds the handler of answers that uses the model of the conversation. Call it once per bus, without registerAiHandlers. */
export function registerCheckHandler(bus: EventBus): void {
  bus.on(
    AI_RUN_REQUESTED,
    async (event) => {
      const model = models.get(event.entity.id);
      if (model) await answerConversation(event, { model, fallback: null });
    },
    { group: "ai" },
  );
}

async function settle(bus: EventBus, tenantId: string): Promise<void> {
  while ((await bus.deliver(new Date(), { tenantId })) > 0);
}

async function command<Input, Value>(context: RequestContext, run: Command<Input, Value>, input: Input & Record<string, unknown>): Promise<Value> {
  const result = await executeCommand(run, context, input, { idempotencyKey: newId() });
  if (!result.ok) throw new Error(`The check company was not made: ${run.name} was refused with ${JSON.stringify(result.errors)}`);
  return result.value;
}

/** The start of the address of each company of the check, by which the cleanup finds them. No real company can take it. */
export const CHECK_SLUG_PREFIX = AI_CHECK_SLUG_PREFIX;
/** The domain of the emails of the users of the check. */
export const CHECK_EMAIL_DOMAIN = "check.example";

/**
 * Makes a company with the services and documents given, its assistant switched on, and a chat widget. The documents
 * are read by the handlers of the bus before it returns. Cost: about 20 commands and the reading of each document.
 */
export async function makeCompany(
  bus: EventBus,
  company: { name: string; timeZone: string },
  data: Pick<World, "services" | "documents"> & Partial<Pick<Start, "instructions" | "assistantHours">>,
): Promise<CheckCompany> {
  const userId = newId();
  const email = `${CHECK_SLUG_PREFIX}${userId}@${CHECK_EMAIL_DOMAIN}`;
  await asSystem((tx) => tx.appUser.create({ data: { id: userId, email, fullName: "Olivia Owner", emailVerifiedAt: new Date() } }));
  const { id } = await provisionCompany(
    { slug: `${CHECK_SLUG_PREFIX}${newId().slice(-12)}`, legalName: company.name, industry: "service_and_maintenance", country: "US", timeZone: company.timeZone, currency: "USD" },
    {
      steps: {
        company: async (scope) => {
          await setUpCompany(scope, { userId, email, fullName: "Olivia Owner", ip: null }, company.timeZone, ADDRESS, { phone: "", email: "" });
          await scope.tx.location.updateMany({ data: { businessHours: OPEN_ALWAYS } });
        },
      },
    },
  );
  const access = await staffAccess(id, userId);
  if (!access) throw new Error("The founder of the check company is not a member of it.");
  const context = staffContext(id, access, newId(), null);
  const agentId = await withTenant(id, async (tx) => (await tx.aiAgent.findFirstOrThrow({ select: { id: true } })).id);
  await command(context, saveAiAgent, {
    id: agentId,
    input: { enabled: true, instructions: data.instructions ?? null, operatingHours: { mode: data.assistantHours ?? "always" } },
  });
  const widgetId = (await command(context, saveWidget, { input: { name: "Website", allowedOrigins: [WIDGET_ORIGIN] } })).id;
  for (const service of data.services) {
    await command(context, saveCatalogItem, {
      input: { kind: "SERVICE", name: service.name, unit: "visit", durationMinutes: service.minutes, price: { amount: BigInt(service.cents), currency: "USD" }, place: service.place === "location" ? "LOCATION" : "CUSTOMER" },
    });
  }
  for (const document of data.documents) {
    const content = new TextEncoder().encode(document.text);
    const file = await command(context, createUpload, { name: `${document.title}.md`, mimeType: MARKDOWN, size: BigInt(content.length) });
    await fileStore().write({ key: uploadKeyOf(id, file.id), content, contentType: MARKDOWN });
    await command(context, uploadKnowledge, { title: document.title, audience: document.audience === "staff" ? "STAFF" : "CUSTOMER", fileId: file.id });
  }
  await settle(bus, id);
  return { id, userId, widgetId };
}

/** The tool calls, shown text and end of a conversation, as the database holds them. */
async function outcomeOf(tenantId: string, conversationId: string) {
  return withTenant(tenantId, async (tx) => {
    const runs = await tx.aiRun.findMany({
      where: { conversationId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { costMicros: true, outcome: true, toolCalls: { orderBy: { position: "asc" }, select: { tool: true } } },
    });
    const messages = await tx.message.findMany({ where: { conversationId, authorType: "ai" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { body: true, kind: true } });
    const conversation = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { status: true } });
    const handoff = await tx.handoff.findFirst({ where: { conversationId }, orderBy: [{ requestedAt: "desc" }, { id: "desc" }], select: { reason: true } });
    const last = messages.at(-1);
    // A conversation that AI never had goes to a person without a handoff, such as outside the hours of the assistant.
    const end = conversation.status === "human_queued" ? (handoff ? `handoff:${handoff.reason}` : "person") : last?.kind === "proposal" ? "proposal" : conversation.status === "waiting_customer" ? "replied" : conversation.status;
    return {
      tools: runs.flatMap((run) => run.toolCalls.map((call) => call.tool)),
      shown: messages.filter((message) => message.kind === "text").map((message) => message.body),
      costUsd: runs.reduce((sum, run) => sum + Number(run.costMicros ?? BigInt(0)), 0) / 1_000_000,
      end,
    };
  });
}

/** Compares what happened with what the case expects; each difference is one line. */
export function differences(expected: ConversationCase["expect"], found: { tools: string[]; shown: string[]; end: string }): string[] {
  const problems: string[] = [];
  if (JSON.stringify(found.tools) !== JSON.stringify(expected.tools)) problems.push(`tools ${JSON.stringify(found.tools)}, expected ${JSON.stringify(expected.tools)}`);
  const text = found.shown.join(" ").toLowerCase();
  for (const words of expected.say) if (!text.includes(words.toLowerCase())) problems.push(`does not say "${words}"`);
  for (const words of expected.neverSay) if (text.includes(words.toLowerCase())) problems.push(`says "${words}"`);
  if (found.end !== expected.end) problems.push(`ends ${found.end}, expected ${expected.end}`);
  return problems;
}

/**
 * Runs one case once in the company: a new visitor writes each message, and the model under test answers it. With the
 * scripted fake, each turn plays the answers of the case.
 */
export async function runCase(bus: EventBus, company: CheckCompany, testCase: ConversationCase, model: LanguageModel): Promise<CaseResult> {
  const visitorHash = `check-${newId()}`;
  let conversationId: string | null = null;
  const started = Date.now();
  for (const turn of testCase.turns) {
    if ("play" in model) (model as ScriptedModel).play(turn.fake);
    // The model is known before the message: the handler finds it as soon as the event is delivered.
    const pending: string | null = conversationId;
    const result = await executeCommand(receiveVisitorMessage, visitorContext(company.id, newId()), { channelId: company.widgetId, visitorHash, clientId: newId(), body: turn.customer }, { idempotencyKey: newId() });
    if (!result.ok) throw new Error(`The visitor message was refused: ${JSON.stringify(result.errors)}`);
    conversationId = (result.value as { conversationId: string }).conversationId;
    if (pending !== conversationId) models.set(conversationId, model);
    await settle(bus, company.id);
  }
  const ms = Date.now() - started;
  models.delete(conversationId!);
  const found = await outcomeOf(company.id, conversationId!);
  const problems = differences(testCase.expect, found);
  return { passed: problems.length === 0, problems, ms, ...found };
}
