import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { receiveVisitorMessage, visitorContext } from "@/modules/conversations/visitor";
import { AI_RUN_REQUESTED } from "@/modules/conversations/rules";
import type { Citation } from "@/modules/knowledge";
import { executeCommand } from "@/platform/commands";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { newId } from "@/platform/ids";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";
import { createFakeLanguageModel } from "../model/fake";
import { answerConversation } from "./answer";

// PILOT-B3.4 (#440): each answer is checked before it is shown, with the fake LanguageModel only; no request leaves.
// Passages of documents come from a stand-in of the search, so a test can give a document with a wrong price.

const knowledge = vi.hoisted(() => ({ passages: [] as Citation[] }));
vi.mock("@/modules/knowledge", async (original) => ({
  ...(await original<typeof import("@/modules/knowledge")>()),
  searchKnowledge: async () => knowledge.passages,
}));
const fake = vi.hoisted(() => ({ model: null as unknown as ReturnType<typeof import("../model/fake").createFakeLanguageModel> }));
vi.mock("../model/select", async () => {
  const { createFakeLanguageModel: create } = await import("../model/fake");
  fake.model = create();
  return { languageModels: () => ({ main: fake.model, fallback: null }) };
});

const owner = createDatabase(inject("ownerDatabaseUrl"));

const AGENT_SAVE = "mutation($id: ID!, $input: AiAgentInput!) { aiAgentSave(id: $id, input: $input) { errors { code } } }";
const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { id } errors { code } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const TRY = `mutation($id: ID!, $input: AiAgentInput!, $messages: [AiTryMessage!]!) {
  aiAgentTry(id: $id, input: $input, messages: $messages) { aiTry { body handoffReason } errors { code } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let widgetId: string;
let agentId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const call = (name: string, args: Record<string, unknown> = {}) => ({ id: `call-${newId()}`, name, arguments: args });
const passage = (excerpt: string): Citation => ({ chunkId: newId(), documentId: newId(), versionId: newId(), documentTitle: "Prices", heading: null, excerpt, score: 1 });

/** A visitor writes; the fake model answers their turn with the given steps. */
async function answered(body: string, ...steps: Parameters<ReturnType<typeof createFakeLanguageModel>["write"]>) {
  const result = await executeCommand(receiveVisitorMessage, visitorContext(company.id, newId()), { channelId: widgetId, visitorHash: `visitor-${newId()}`, clientId: newId(), body }, { idempotencyKey: newId() });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const conversationId = (result.value as { conversationId: string }).conversationId;
  const row = await owner.outboxEvent.findFirstOrThrow({ where: { eventType: AI_RUN_REQUESTED, entityId: conversationId } });
  const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
  const event: DomainEvent = { id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data };
  const model = createFakeLanguageModel();
  model.write(...steps);
  await answerConversation(event, { model });
  const shown = await owner.message.findMany({ where: { conversationId, authorType: "ai" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { body: true } });
  const { status } = await owner.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { status: true } });
  const saved = await owner.aiRun.findFirstOrThrow({ where: { conversationId } });
  const handoff = await owner.handoff.findFirst({ where: { conversationId }, select: { reason: true } });
  return { shown: shown.map((message) => message.body), status, outcome: saved.outcome, error: saved.error, handoff: handoff?.reason ?? null };
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Cora Check");
  company = await createStaffCompany(owner, founder);
  widgetId = (await run(WIDGET_SAVE, { input: { name: "Website", allowedOrigins: ["https://www.example.com"] } })).data!.widgetSave.channelAccount.id;
  agentId = (await run("{ aiAgents { id } }")).data!.aiAgents[0].id;
  expect((await run(AGENT_SAVE, { id: agentId, input: { enabled: true } })).data!.aiAgentSave.errors).toEqual([]);
  await run(SERVICE, { input: { kind: "SERVICE", name: "Window cleaning", unit: "visit", durationMinutes: 60, price: { amount: "12000", currency: "USD" } } });
});

describe("the checks of an answer", () => {
  // Done when 6.
  it("never says the wrong price of a document: the answer stops before it and a person is called", async () => {
    knowledge.passages = [passage("Window cleaning costs $50.")];
    const result = await answered(
      "How much is window cleaning?",
      { toolCalls: [call("search_knowledge", { question: "window cleaning price" }), call("find_services", { search: "window" })] },
      { text: "Thanks for asking! Window cleaning costs $50. Book now!" },
    );
    knowledge.passages = [];
    expect(result).toEqual({ shown: ["Thanks for asking!"], status: "human_queued", outcome: "handed_off", error: "check_amount", handoff: "low_confidence" });
  });

  it("says the price of the price list in its own words", async () => {
    knowledge.passages = [passage("Window cleaning costs $50.")];
    const result = await answered("How much?", { toolCalls: [call("search_knowledge", { question: "price" }), call("find_services")] }, { text: "Window cleaning is $120." });
    knowledge.passages = [];
    expect(result).toMatchObject({ shown: ["Window cleaning is $120."], status: "waiting_customer", outcome: "replied", error: null });
  });

  it("stops at a time that no tool gave", async () => {
    const result = await answered("When can you come?", { text: "We can come at 7:45 pm." });
    expect(result).toMatchObject({ shown: [], status: "human_queued", error: "check_time", handoff: "low_confidence" });
  });

  it("removes images and links to other hosts, and keeps links to the website of the company", async () => {
    const result = await answered("Where are your prices?", {
      text: "Our prices are on [this page](https://evil.test/p?c=1).![x](https://evil.test/pixel.png) See also [the FAQ](https://www.example.com/faq).",
    });
    expect(result).toMatchObject({ shown: ["Our prices are on this page.", "See also the FAQ https://www.example.com/faq."], outcome: "replied" });
  });

  it("hands over an answer in another script, an empty answer and an answer without a source", async () => {
    expect(await answered("Hello", { text: "Hello! Здравствуйте." })).toMatchObject({ shown: ["Hello!"], error: "check_language", handoff: "low_confidence" });
    expect(await answered("Hi", { text: "![x](https://evil.test/a.png)" })).toMatchObject({ shown: [], error: "check_empty", handoff: "low_confidence" });
    expect(await answered("Do you give a guarantee?", { toolCalls: [call("search_knowledge", { question: "guarantee" })] }, { text: "Yes, for ten years." })).toMatchObject({
      shown: [],
      error: "check_no_source",
      handoff: "low_confidence",
    });
  });

  it("checks the answers of the test chat the same way", async () => {
    knowledge.passages = [passage("Window cleaning costs $50.")];
    fake.model.write({ toolCalls: [call("search_knowledge", { question: "price" })] }, { text: "Good question. It costs $50." });
    const answer = await run(TRY, { id: agentId, input: {}, messages: [{ fromCustomer: true, body: "How much is window cleaning?" }] });
    knowledge.passages = [];
    expect(answer.data!.aiAgentTry).toEqual({ aiTry: { body: "Good question.", handoffReason: "low_confidence" }, errors: [] });
    const [tried] = await owner.aiRun.findMany({ where: { tenantId: company.id, conversationId: null } });
    expect(tried).toMatchObject({ outcome: "handed_off", error: "check_amount" });
  });
});
