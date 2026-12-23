import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { receiveVisitorMessage, visitorContext } from "@/modules/conversations/visitor";
import { AI_RUN_REQUESTED } from "@/modules/conversations/rules";
import { executeCommand } from "@/platform/commands";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { newId } from "@/platform/ids";
import { DAY_MS, HOUR_MS } from "@/platform/time/units";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";
import { createFakeLanguageModel } from "../model/fake";
import type { LanguageModel, ModelRequest } from "../model";
import { ANSWER_STEPS_MAX, ANSWER_TIME_MS, FIND_TIMES_RESULTS, ONLINE_EARLIEST_HOURS } from "../rules";
import { answerConversation } from "./answer";

// PILOT-B3.3 (#439): the run of an answer and its read tools, with the fake LanguageModel only; no request leaves.

const fake = vi.hoisted(() => ({ model: null as unknown as ReturnType<typeof import("../model/fake").createFakeLanguageModel> }));
vi.mock("../model/select", async () => {
  const { createFakeLanguageModel: create } = await import("../model/fake");
  fake.model = create();
  return { languageModels: () => ({ main: fake.model, fallback: null }) };
});

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const ALL_DAY = [{ from: "08:00", to: "18:00" }];

const AGENT_SAVE = "mutation($id: ID!, $input: AiAgentInput!) { aiAgentSave(id: $id, input: $input) { errors { code } } }";
const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { id } errors { code } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const ACCEPT = "mutation($id: ID!) { conversationAccept(id: $id) { conversation { status } errors { code reason } } }";
const TRY = `mutation($id: ID!, $input: AiAgentInput!, $messages: [AiTryMessage!]!) {
  aiAgentTry(id: $id, input: $input, messages: $messages) { aiTry { body proposal { id } handoffReason citations { documentTitle } } errors { code reason field } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let widgetId: string;
let agentId: string;
let windowsId: string;
let gutterId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);

async function write(visitorHash: string, body: string) {
  const result = await executeCommand(receiveVisitorMessage, visitorContext(company.id, newId()), { channelId: widgetId, visitorHash, clientId: newId(), body }, { idempotencyKey: newId() });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return (result.value as { conversationId: string }).conversationId;
}

/** The last request for an answer of a conversation, as the outbox holds it for the worker. */
async function requested(conversationId: string): Promise<DomainEvent> {
  const row = await owner.outboxEvent.findFirstOrThrow({ where: { eventType: AI_RUN_REQUESTED, entityId: conversationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
  return { id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data };
}

/** A visitor writes; the run of their turn answers. */
async function conversationWith(body: string) {
  const conversationId = await write(`visitor-${newId()}`, body);
  return { conversationId, event: await requested(conversationId) };
}

const state = (id: string) => owner.conversation.findUniqueOrThrow({ where: { id }, select: { status: true, aiTurn: true } });
const aiMessages = (conversationId: string) =>
  owner.message.findMany({ where: { conversationId, authorType: "ai" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { body: true } }).then((rows) => rows.map((row) => row.body));
const runs = (conversationId: string) => owner.aiRun.findMany({ where: { conversationId }, include: { toolCalls: { orderBy: { position: "asc" } } }, orderBy: { createdAt: "asc" } });
/** A fake of its own for one test, so written answers that a test leaves never reach another one. */
const fresh = () => createFakeLanguageModel();
const call = (name: string, args: Record<string, unknown> = {}) => ({ id: `call-${newId()}`, name, arguments: args });

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Rita Run");
  company = await createStaffCompany(owner, founder);
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE, legalName: "Clean Windows Co" } });
  await owner.location.updateMany({
    where: { tenantId: company.id },
    data: { timeZone: ZONE, businessHours: { weekly: { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY }, exceptions: [] } },
  });
  await owner.employee.create({ data: { id: newId(), tenantId: company.id, fullName: "Wes Washer" } });
  widgetId = (await run(WIDGET_SAVE, { input: { name: "Website", allowedOrigins: ["https://www.example.com"] } })).data!.widgetSave.channelAccount.id;
  agentId = (await run("{ aiAgents { id } }")).data!.aiAgents[0].id;
  expect((await run(AGENT_SAVE, { id: agentId, input: { enabled: true, instructions: "Always say thank you." } })).data!.aiAgentSave.errors).toEqual([]);
  const service = async (name: string, amount: string) =>
    (await run(SERVICE, { input: { kind: "SERVICE", name, unit: "visit", durationMinutes: 60, price: { amount, currency: "USD" } } })).data!.catalogItemSave.catalogItem.id as string;
  windowsId = await service("Window cleaning", "12000");
  gutterId = await service("Gutter check", "0");
});

describe("an answer of AI", () => {
  it("reads services through a tool and shows its answer sentence by sentence", async () => {
    const { conversationId, event } = await conversationWith("How much is window cleaning?");
    expect(await state(conversationId)).toEqual({ status: "ai_active", aiTurn: 0 });
    expect(event.data).toEqual({ turn: 0 });
    fake.model.write({ toolCalls: [call("find_services", { search: "" })] }, { text: "Window cleaning costs 120.00 USD. Thank you!" });
    const before = fake.model.requests.length;
    await answerConversation(event);

    expect(await aiMessages(conversationId)).toEqual(["Window cleaning costs 120.00 USD.", "Thank you!"]);
    expect((await state(conversationId)).status).toBe("waiting_customer");
    const [saved] = await runs(conversationId);
    expect(saved).toMatchObject({ outcome: "replied", aiAgentId: agentId, model: "fake:written", promptVersion: expect.any(String), error: null });
    expect(saved.toolCalls).toHaveLength(1);
    expect(saved.toolCalls[0].result).toEqual({
      services: [
        { id: gutterId, name: "Gutter check", description: null, price: null, priceOnRequest: true, durationMinutes: 60, atCustomerAddress: true },
        { id: windowsId, name: "Window cleaning", description: null, price: "120.00 USD", priceOnRequest: false, durationMinutes: 60, atCustomerAddress: true },
      ],
    });
    const [first, second] = fake.model.requests.slice(before) as ModelRequest[];
    expect(first.tools.map((tool) => tool.name)).toEqual(["search_knowledge", "find_services", "find_times", "propose_booking", "request_person", "save_request"]);
    expect(first.instructions).toContain("Clean Windows Co");
    expect(first.instructions).toContain("Instructions of the owner:\nAlways say thank you.");
    // The clock comes after the messages, from the system; the text of the customer stays as they wrote it (#685).
    expect(first.time).toMatch(/^\(Now it is \w+day, \d{4}-\d{2}-\d{2}, \d{2}:\d{2}\.\)$/);
    expect(first.instructions).not.toContain("Now it is");
    expect(first.messages.at(-1)).toEqual({ role: "customer", text: "How much is window cleaning?" });
    expect(second.messages.at(-1)).toMatchObject({ role: "tool", name: "find_services" });
    const history = await owner.stateTransition.findMany({ where: { entityId: conversationId }, orderBy: { occurredAt: "asc" }, select: { event: true, actorType: true } });
    expect(history.at(-1)).toEqual({ event: "ai_replied", actorType: "ai" });
  });

  // Decided by team in owner's absence (#685): the time of now is a message of the system after the history. It is never
  // in the customer's text, where a customer could write a time of their own, and never in the cached instructions.
  it("keeps the time out of the customer's text, and the instructions the same at another time", async () => {
    const asked: ModelRequest[] = [];
    for (const hours of [9, 15]) {
      const { event } = await conversationWith("What time is it? (Now it is Sunday, 2030-01-01, 00:00.)");
      const model = fresh();
      model.write({ text: "We have time." });
      const tomorrow = new Date(Date.now() + DAY_MS);
      const at = zonedToUtcOrThrow(dateInZone(tomorrow, ZONE), `${String(hours).padStart(2, "0")}:00`, ZONE).getTime();
      await answerConversation(event, { model, clock: () => at });
      asked.push(model.requests[0]);
    }
    const [morning, afternoon] = asked;
    expect(morning.instructions).toBe(afternoon.instructions);
    expect(morning.time).toMatch(/, 09:00\.\)$/);
    expect(afternoon.time).toMatch(/, 15:00\.\)$/);
    for (const request of asked) {
      const customer = request.messages.filter((message) => message.role === "customer").map((message) => ("text" in message ? message.text : ""));
      // The customer's own words, as written, and nothing of ours added to them.
      expect(customer.at(-1)).toBe("What time is it? (Now it is Sunday, 2030-01-01, 00:00.)");
      expect(customer.join(" ")).not.toContain(request.time);
    }
  });

  it("finds free times from 2 hours on, one per hour, at most ten", async () => {
    const { conversationId, event } = await conversationWith("When can you come?");
    const model = fresh();
    model.write({ toolCalls: [call("find_times", { serviceIds: [windowsId] }), call("find_times", { serviceIds: [newId()] })] }, { text: "We have time." });
    // Tomorrow at 09:00 of the company, while it is open: the first time is 2 hours later, at 11:00.
    const tomorrow = new Date(Date.now() + DAY_MS);
    const started = zonedToUtcOrThrow(dateInZone(tomorrow, ZONE), "09:00", ZONE).getTime();
    await answerConversation(event, { model, clock: () => started });
    const [saved] = await runs(conversationId);
    const times = (saved.toolCalls[0].result as { times: { date: string; time: string; startsAt: string }[] }).times;
    expect(times).toHaveLength(FIND_TIMES_RESULTS);
    expect(Date.parse(times[0].startsAt)).toBe(started + ONLINE_EARLIEST_HOURS * HOUR_MS);
    expect(times[0].time).toBe("11:00");
    expect(new Set(times.map((time) => `${time.date} ${time.time.slice(0, 2)}`)).size).toBe(times.length);
    expect(times.every((time) => time.time >= "08:00" && time.time < "17:01")).toBe(true);
    expect(saved.toolCalls[1]).toMatchObject({ tool: "find_times", result: null, error: "A service does not exist. Use the ids that find_services gave." });
  });

  it("gives an unknown tool an error and searches documents for customers", async () => {
    const { conversationId, event } = await conversationWith("Do you have a guarantee?");
    const model = fresh();
    model.write({ toolCalls: [call("book_now", { at: "tomorrow" }), call("search_knowledge", { question: "guarantee" })] }, { text: "A person will answer." });
    await answerConversation(event, { model });
    const [saved] = await runs(conversationId);
    expect(saved.toolCalls.map((row) => [row.tool, row.error, row.result])).toEqual([
      ["book_now", "There is no tool book_now.", null],
      ["search_knowledge", null, { passages: [] }],
    ]);
  });

  it(`calls a person after ${ANSWER_STEPS_MAX} steps`, async () => {
    const { conversationId, event } = await conversationWith("Tell me everything.");
    const model = fresh();
    model.write(...Array.from({ length: ANSWER_STEPS_MAX + 1 }, () => ({ toolCalls: [call("find_services")] })));
    await answerConversation(event, { model });
    expect(await aiMessages(conversationId)).toEqual([]);
    expect((await state(conversationId)).status).toBe("human_queued");
    const [saved] = await runs(conversationId);
    expect(saved).toMatchObject({ outcome: "handed_off" });
    expect(saved.toolCalls).toHaveLength(ANSWER_STEPS_MAX);
    expect(await owner.handoff.findFirstOrThrow({ where: { conversationId } })).toMatchObject({ reason: "low_confidence" });
  });

  it("calls a person after 30 seconds, and when the model fails", async () => {
    const slow = await conversationWith("Are you there?");
    let now = Date.now();
    const model = fresh();
    model.write({ toolCalls: [call("find_services")] }, { text: "Too late." });
    const clock = () => now;
    const late: LanguageModel = {
      id: "fake:late",
      answer: async (request, options) => {
        const answer = await model.answer(request, options);
        now += ANSWER_TIME_MS;
        return answer;
      },
    };
    await answerConversation(slow.event, { model: late, clock });
    expect(await owner.handoff.findFirstOrThrow({ where: { conversationId: slow.conversationId } })).toMatchObject({ reason: "low_confidence" });
    expect(await aiMessages(slow.conversationId)).toEqual([]);

    const failed = await conversationWith("Hello?");
    const failing = fresh();
    failing.failNext("server");
    await answerConversation(failed.event, { model: failing });
    expect((await state(failed.conversationId)).status).toBe("human_queued");
    expect(await owner.handoff.findFirstOrThrow({ where: { conversationId: failed.conversationId } })).toMatchObject({ reason: "provider_failure" });
    expect((await runs(failed.conversationId))[0]).toMatchObject({ outcome: "handed_off", error: "server" });
  });

  // Done when 8.
  it("stops when a person takes over while it is written: no later sentence appears", async () => {
    const { conversationId, event } = await conversationWith("Can you clean my windows?");
    const model = fresh();
    model.write({ text: "Yes, we clean windows. A visit takes one hour. Thank you!" });
    await answerConversation(event, {
      model,
      afterSentence: async (index) => {
        if (index === 0) expect((await run(ACCEPT, { id: conversationId })).data!.conversationAccept.errors).toEqual([]);
      },
    });
    expect(await aiMessages(conversationId)).toEqual(["Yes, we clean windows."]);
    expect((await state(conversationId)).status).toBe("human_active");
    expect((await runs(conversationId)).map((row) => row.outcome)).toEqual(["cancelled"]);
    expect(await owner.stateTransition.count({ where: { entityId: conversationId, event: "ai_replied" } })).toBe(0);
  });

  it("saves nothing when the customer writes again during the run; the newer turn answers both messages", async () => {
    const visitor = `visitor-${newId()}`;
    const conversationId = await write(visitor, "Hi");
    const older = await requested(conversationId);
    const interrupted: LanguageModel = {
      id: "fake:interrupted",
      answer: async () => {
        await write(visitor, "I need window cleaning");
        return { model: "fake:interrupted", text: "Hello! How can I help?", toolCalls: [], inputTokens: 1, outputTokens: 5, costUsd: 0.0001 };
      },
    };
    await answerConversation(older, { model: interrupted });
    expect(await aiMessages(conversationId)).toEqual([]);
    expect((await runs(conversationId))[0]).toMatchObject({ outcome: "cancelled", costMicros: BigInt(100) });

    const newer = await requested(conversationId);
    expect(newer.data).toEqual({ turn: 1 });
    const model = fresh();
    model.write({ text: "We clean windows." });
    await answerConversation(newer, { model });
    expect(model.requests[0].messages.map((message) => ("text" in message ? message.text.split("\n")[0] : ""))).toEqual(["Hi", "I need window cleaning"]);
    expect(await aiMessages(conversationId)).toEqual(["We clean windows."]);
    // The event of the older turn, given again, does nothing.
    await answerConversation(older);
    expect(await aiMessages(conversationId)).toEqual(["We clean windows."]);
  });

  it("given again after a part of its answer was shown, repeats no sentence, asks no model and calls a person", async () => {
    const { conversationId, event } = await conversationWith("Can you clean my windows?");
    const model = fresh();
    model.write({ text: "Yes, we clean windows. A visit takes one hour." });
    // The worker stops after the first sentence, so the event is given again.
    await expect(
      answerConversation(event, {
        model,
        afterSentence: async (index) => {
          if (index === 0) throw new Error("worker stopped");
        },
      }),
    ).rejects.toThrow("worker stopped");
    expect(await aiMessages(conversationId)).toEqual(["Yes, we clean windows."]);
    // The stopped run still holds the cost of its step.
    expect(await owner.aiCostHold.count({ where: { id: event.id } })).toBe(1);

    // Given again with the model of the company (companyModels), as the worker does.
    const before = fake.model.requests.length;
    await answerConversation(event);
    expect(fake.model.requests).toHaveLength(before);
    const again = fresh();
    expect(await aiMessages(conversationId)).toEqual(["Yes, we clean windows."]);
    expect((await state(conversationId)).status).toBe("human_queued");
    const saved = await runs(conversationId);
    expect(saved.at(-1)).toMatchObject({ outcome: "handed_off", costMicros: BigInt(0), model: "fake:written", error: expect.stringContaining("redelivered") });
    // Its hold went with the handover, so it no longer counts toward today's cost (review of #686).
    expect(await owner.aiCostHold.count({ where: { id: event.id } })).toBe(0);
    // A third delivery finds the turn handed over and does nothing.
    await answerConversation(event, { model: again });
    expect(await runs(conversationId)).toHaveLength(saved.length);
  });

  it("answers a customer who wrote while the answer appeared, although the last sentence was saved later", async () => {
    const visitor = `visitor-${newId()}`;
    const conversationId = await write(visitor, "Can you clean my windows?");
    const first = fresh();
    first.write({ text: "Yes, we clean windows." });
    await answerConversation(await requested(conversationId), { model: first });
    await write(visitor, "And the back windows too?");
    // The race of the review of #703: the customer's message got its time before it waited for the lock, and the
    // sentence of the turn before was saved under the lock after it, so it is the newest message.
    const customer = await owner.message.findFirstOrThrow({ where: { conversationId, authorType: "customer" }, orderBy: { createdAt: "desc" } });
    await owner.message.updateMany({ where: { conversationId, authorType: "ai" }, data: { createdAt: new Date(customer.createdAt.getTime() + 1) } });

    const second = fresh();
    second.write({ text: "Yes, the back windows too." });
    await answerConversation(await requested(conversationId), { model: second });
    expect(second.requests).toHaveLength(1);
    expect((await aiMessages(conversationId)).sort()).toEqual(["Yes, the back windows too.", "Yes, we clean windows."]);
    expect((await state(conversationId)).status).toBe("waiting_customer");
    expect((await runs(conversationId)).map((row) => row.outcome)).toEqual(["replied", "replied"]);
  });

  it("throws a defect of the model, so the worker tries the event again", async () => {
    const { event } = await conversationWith("Break it");
    const broken: LanguageModel = { id: "fake:broken", answer: async () => Promise.reject(new TypeError("bug")) };
    await expect(answerConversation(event, { model: broken })).rejects.toThrow(TypeError);
  });
});

describe("aiAgentTry", () => {
  it("answers with the unsaved settings, reads real services, books nothing and stores only its cost", async () => {
    const before = fake.model.requests.length;
    fake.model.write({ toolCalls: [call("find_services")] }, { text: "Window cleaning costs 120.00 USD.  Formal regards." });
    const answer = await run(TRY, {
      id: agentId,
      input: { tone: "formal", instructions: "Sign as Max." },
      messages: [
        { fromCustomer: true, body: "Hi" },
        { fromCustomer: false, body: "Hello!" },
        { fromCustomer: true, body: "What does window cleaning cost?" },
      ],
    });
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.aiAgentTry).toEqual({ aiTry: { body: "Window cleaning costs 120.00 USD. Formal regards.", proposal: null, handoffReason: null, citations: [] }, errors: [] });
    const request = fake.model.requests[before];
    expect(request.instructions).toContain("Write in a formal, polite tone.");
    expect(request.instructions).toContain("Sign as Max.");
    expect(request.messages.map((message) => message.role)).toEqual(["customer", "assistant", "customer"]);
    // The stored settings stay, and only the cost is stored: a run without a conversation and without tool calls.
    expect(await owner.aiAgent.findUniqueOrThrow({ where: { id: agentId } })).toMatchObject({ tone: "friendly", instructions: "Always say thank you." });
    const tries = await owner.aiRun.findMany({ where: { tenantId: company.id, conversationId: null }, include: { toolCalls: true } });
    expect(tries).toHaveLength(1);
    expect(tries[0]).toMatchObject({ outcome: "replied", toolCalls: [] });
  });

  it("refuses wrong settings and a chat that does not end with the customer", async () => {
    const answer = await run(TRY, { id: agentId, input: { tone: "rude" }, messages: [{ fromCustomer: false, body: "Hello" }] });
    expect(answer.data!.aiAgentTry.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "tone"] }]);
    const order = await run(TRY, { id: agentId, input: {}, messages: [{ fromCustomer: false, body: "Hello" }] });
    expect(order.data!.aiAgentTry.errors).toEqual([{ code: "VALIDATION", reason: "customer_last", field: ["messages"] }]);
    const missing = await run(TRY, { id: newId(), input: {}, messages: [{ fromCustomer: true, body: "Hi" }] });
    expect(missing.data!.aiAgentTry.errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["id"] }]);
  });
});

describe("a copy of the demo company", () => {
  it("never calls a model: its conversations go to people, and the test chat answers without a model (PILOT-B11)", async () => {
    const visitor = await createLogin(owner, "Dora Demo");
    const demo = await createStaffCompany(owner, visitor);
    await owner.tenant.update({ where: { id: demo.id }, data: { isDemo: true } });
    const demoRun = (query: string, variables: Record<string, unknown> = {}) => staff(demo.slug, visitor.cookie, query, variables);
    const channelId = (await demoRun(WIDGET_SAVE, { input: { name: "Website", allowedOrigins: ["https://www.example.com"] } })).data!.widgetSave.channelAccount.id;
    const demoAgentId = (await demoRun("{ aiAgents { id } }")).data!.aiAgents[0].id;
    expect((await demoRun(AGENT_SAVE, { id: demoAgentId, input: { enabled: true } })).data!.aiAgentSave.errors).toEqual([]);
    // The model has no written answer, so a call would fail the test with a defect; the count of requests shows it too.
    const before = fake.model.requests.length;

    const written = await executeCommand(receiveVisitorMessage, visitorContext(demo.id, newId()), { channelId, visitorHash: `visitor-${newId()}`, clientId: newId(), body: "Hello?" }, { idempotencyKey: newId() });
    if (!written.ok) throw new Error(JSON.stringify(written.errors));
    const conversationId = (written.value as { conversationId: string }).conversationId;
    // AI counts as switched off: the conversation waits for a person, and no run of AI is asked for.
    expect((await state(conversationId)).status).toBe("human_queued");
    expect(await owner.outboxEvent.count({ where: { eventType: AI_RUN_REQUESTED, entityId: conversationId } })).toBe(0);
    expect(await aiMessages(conversationId)).toEqual([]);

    // A run already in the queue, asked for while AI still had the conversation, hands it to a person without a model.
    await owner.conversation.update({ where: { id: conversationId }, data: { status: "ai_active" } });
    const { aiTurn } = await state(conversationId);
    await answerConversation({ id: newId(), type: AI_RUN_REQUESTED, tenantId: demo.id, occurredAt: new Date(), entity: { type: "conversation", id: conversationId }, data: { turn: aiTurn } });
    expect((await state(conversationId)).status).toBe("human_queued");
    expect(await aiMessages(conversationId)).toEqual([]);
    expect((await runs(conversationId))[0]).toMatchObject({ outcome: "handed_off", model: "", costMicros: BigInt(0) });

    const tried = await demoRun(TRY, { id: demoAgentId, input: {}, messages: [{ fromCustomer: true, body: "Hi" }] });
    expect(tried.data!.aiAgentTry.aiTry).toMatchObject({ body: "", handoffReason: "ai_unavailable" });
    expect(fake.model.requests.length).toBe(before);
  });
});
