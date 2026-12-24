import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { log } from "@/platform/log";
import { receiveVisitorMessage, visitorContext } from "@/modules/conversations/visitor";
import { AI_RUN_REQUESTED } from "@/modules/conversations/rules";
import { executeCommand } from "@/platform/commands";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { newId } from "@/platform/ids";
import { DAY_MS } from "@/platform/time/units";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";
import { withTenant } from "@/platform/tenancy";
import { openState, spentToday } from "../availability";
import { ModelUnavailableError, type LanguageModel, type ModelAnswer } from "../model";
import { createFakeLanguageModel, type FakeLanguageModel } from "../model/fake";
import { COST_HOLD_LIFE_MS, FALLBACK_AFTER_MS, REPLAYED_COST_ERROR, HANDOFF_SUMMARY_MAX, MICROS_PER_USD, STEP_COST_HOLD_USD } from "../rules";
import { answerConversation } from "./answer";

// PILOT-B3.5 (#441): request_person, save_request, the fallback model, the hours of the assistant and the daily cost,
// with fake models only; no request leaves.

const fake = vi.hoisted(() => ({ model: null as unknown as ReturnType<typeof import("../model/fake").createFakeLanguageModel> }));
vi.mock("../model/select", async () => {
  const { createFakeLanguageModel: create } = await import("../model/fake");
  fake.model = create();
  return { languageModels: () => ({ main: fake.model, fallback: null }) };
});

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const WEEKLY_ALL_DAY = { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY, sat: ALL_DAY, sun: ALL_DAY };

const AGENT_SAVE = "mutation($id: ID!, $input: AiAgentInput!) { aiAgentSave(id: $id, input: $input) { errors { code } } }";
const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { id } errors { code } } }";
const TRY = `mutation($id: ID!, $input: AiAgentInput!, $messages: [AiTryMessage!]!) {
  aiAgentTry(id: $id, input: $input, messages: $messages) { aiTry { body handoffReason } errors { code } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let widgetId: string;
let agentId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const call = (name: string, args: Record<string, unknown> = {}) => ({ id: `call-${newId()}`, name, arguments: args });
const setAgent = async (input: Record<string, unknown>) => expect((await run(AGENT_SAVE, { id: agentId, input })).data!.aiAgentSave.errors).toEqual([]);

/** A visitor writes; returns the conversation, its status after routing, and the request for an answer if AI has it. */
async function write(body: string, visitorHash = `visitor-${newId()}`) {
  const result = await executeCommand(receiveVisitorMessage, visitorContext(company.id, newId()), { channelId: widgetId, visitorHash, clientId: newId(), body }, { idempotencyKey: newId() });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const conversationId = (result.value as { conversationId: string }).conversationId;
  return { conversationId, visitorHash, status: (await state(conversationId)).status };
}

async function requested(conversationId: string): Promise<DomainEvent> {
  const row = await owner.outboxEvent.findFirstOrThrow({ where: { eventType: AI_RUN_REQUESTED, entityId: conversationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
  return { id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data };
}

const state = (id: string) => owner.conversation.findUniqueOrThrow({ where: { id }, select: { status: true, visitorName: true, visitorPhone: true } });
const shown = (conversationId: string) =>
  owner.message.findMany({ where: { conversationId, authorType: "ai" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { body: true } }).then((rows) => rows.map((row) => row.body));
const runsOf = (conversationId: string) => owner.aiRun.findMany({ where: { conversationId }, include: { toolCalls: { orderBy: { position: "asc" } } }, orderBy: { createdAt: "asc" } });
const handoffOf = (conversationId: string) => owner.handoff.findFirstOrThrow({ where: { conversationId }, select: { reason: true, summary: true } });

/** A model that never answers within its time: it says timeout at once and keeps the time it was given. */
function slow(id: string): LanguageModel & { timeouts: number[] } {
  const timeouts: number[] = [];
  return {
    id,
    timeouts,
    answer: async (_request, { timeoutMs }) => {
      timeouts.push(timeoutMs);
      throw new ModelUnavailableError("timeout");
    },
  };
}

/** Today's cost of the company: one run that cost this many US dollars, at an instant. */
async function spent(usd: number, at = new Date()) {
  await owner.aiRun.create({
    data: { id: newId(), tenantId: company.id, aiAgentId: agentId, model: "fake:written", promptVersion: "test", outcome: "replied", inputTokens: 1, outputTokens: 1, costMicros: BigInt(Math.round(usd * MICROS_PER_USD)), latencyMs: 1, createdAt: at },
  });
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Hana Handover");
  company = await createStaffCompany(owner, founder);
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { timeZone: ZONE, businessHours: { weekly: WEEKLY_ALL_DAY, exceptions: [] } } });
  widgetId = (await run(WIDGET_SAVE, { input: { name: "Website", allowedOrigins: ["https://www.example.com"] } })).data!.widgetSave.channelAccount.id;
  agentId = (await run("{ aiAgents { id } }")).data!.aiAgents[0].id;
});

beforeEach(async () => {
  await setAgent({ enabled: true, operatingHours: { mode: "always" } });
  await owner.aiRun.deleteMany({ where: { tenantId: company.id, conversationId: null } });
});

describe("request_person", () => {
  it("hands over after the answer, with the reason and the summary of AI, and tells whether the office is open", async () => {
    const { conversationId, status } = await write("Your worker broke my window!");
    expect(status).toBe("ai_active");
    const model: FakeLanguageModel = createFakeLanguageModel();
    model.write(
      { toolCalls: [call("request_person", { reason: "complaint", summary: "A window broke during the visit. The customer is angry. Nothing tried yet." })] },
      { text: "I am sorry. A person of the company answers you now. Please leave a phone or email." },
    );
    await answerConversation(await requested(conversationId), { model });

    expect(await shown(conversationId)).toEqual(["I am sorry.", "A person of the company answers you now.", "Please leave a phone or email."]);
    expect((await state(conversationId)).status).toBe("human_queued");
    expect(await handoffOf(conversationId)).toEqual({ reason: "complaint", summary: "A window broke during the visit. The customer is angry. Nothing tried yet." });
    const [saved] = await runsOf(conversationId);
    expect(saved.outcome).toBe("handed_off");
    expect(saved.toolCalls[0].result).toEqual({ handedOver: true, officeOpen: true, opensAt: null, contactNeeded: true });
  });

  it("gives the next opening when the office is closed, and the answer may name it", async () => {
    const nineToFive = [{ from: "09:00", to: "17:00" }];
    await owner.location.updateMany({ where: { tenantId: company.id }, data: { businessHours: { weekly: { mon: nineToFive, tue: nineToFive, wed: nineToFive, thu: nineToFive, fri: nineToFive, sat: nineToFive, sun: nineToFive }, exceptions: [] } } });
    try {
      const { conversationId } = await write("Can I talk to someone?");
      const tomorrow = dateInZone(new Date(Date.now() + DAY_MS), ZONE);
      const evening = zonedToUtcOrThrow(tomorrow, "20:00", ZONE).getTime();
      const model = createFakeLanguageModel();
      model.write({ toolCalls: [call("request_person", { reason: "requested", summary: "Wants to talk to a person." })] }, { text: "The office opens at 9:00 am. A person answers you then." });
      await answerConversation(await requested(conversationId), { model, clock: () => evening });
      const [saved] = await runsOf(conversationId);
      expect(saved.toolCalls[0].result).toMatchObject({ officeOpen: false, opensAt: { time: "09:00" } });
      expect(await shown(conversationId)).toEqual(["The office opens at 9:00 am.", "A person answers you then."]);
      expect(await handoffOf(conversationId)).toMatchObject({ reason: "requested" });
    } finally {
      await owner.location.updateMany({ where: { tenantId: company.id }, data: { businessHours: { weekly: WEEKLY_ALL_DAY, exceptions: [] } } });
    }
  });

  // Review of #686: the summary is written from text of the customer, so it is kept short.
  it("keeps at most HANDOFF_SUMMARY_MAX characters of the summary", async () => {
    const { conversationId } = await write("Please let me talk to the owner.");
    const model = createFakeLanguageModel();
    model.write({ toolCalls: [call("request_person", { reason: "requested", summary: "Wants the owner. ".repeat(100) })] }, { text: "A person answers you." });
    await answerConversation(await requested(conversationId), { model });
    expect((await handoffOf(conversationId)).summary).toHaveLength(HANDOFF_SUMMARY_MAX);
  });

  it("refuses an unknown reason, so the model tries again", async () => {
    const { conversationId } = await write("Help");
    const model = createFakeLanguageModel();
    model.write({ toolCalls: [call("request_person", { reason: "bored", summary: "x" })] }, { text: "How can I help?" });
    await answerConversation(await requested(conversationId), { model });
    const [saved] = await runsOf(conversationId);
    expect(saved.toolCalls[0]).toMatchObject({ result: null, error: "The reason is one of requested, complaint, low_confidence." });
    expect((await state(conversationId)).status).toBe("waiting_customer");
  });
});

describe("save_request", () => {
  it("keeps the contact and makes a lead with the need, once", async () => {
    const { conversationId } = await write("Please call me about gutter cleaning");
    const model = createFakeLanguageModel();
    model.write(
      { toolCalls: [call("save_request", { name: "Gus Gutter", need: "Gutter cleaning next week." })] },
      { toolCalls: [call("save_request", { name: "Gus Gutter", phone: "+1 312 555 0100", need: "Gutter cleaning next week." })] },
      { toolCalls: [call("save_request", { phone: "+1 312 555 0100", need: "Again." })] },
      { text: "Thank you. The company calls you." },
    );
    await answerConversation(await requested(conversationId), { model });
    const [saved] = await runsOf(conversationId);
    expect(saved.toolCalls.map((row) => row.error ?? row.result)).toEqual(["Ask for a phone or email first.", { saved: true }, { saved: true }]);
    expect(await state(conversationId)).toMatchObject({ visitorName: "Gus Gutter", visitorPhone: "+13125550100" });
    const leads = await owner.lead.findMany({ where: { conversationId }, select: { contactName: true, contactPhone: true, need: true } });
    expect(leads).toEqual([{ contactName: "Gus Gutter", contactPhone: "+13125550100", need: "Gutter cleaning next week." }]);
  });

  // Review of #686: the request is saved at once, and stays when the run is cancelled before its answer.
  it("keeps the request and its lead when the customer writes again before the answer", async () => {
    const { conversationId, visitorHash } = await write("Call me about the gutters, +1 312 555 0101");
    let calls = 0;
    const model: LanguageModel = {
      id: "fake:interrupted",
      answer: async () => {
        calls += 1;
        // The customer writes again while the model answers; the next step sees the turn is gone.
        if (calls === 1) await write("Also the windows, please.", visitorHash);
        return { model: "fake:interrupted", text: "", toolCalls: [call("save_request", { phone: "+1 312 555 0101", need: "Gutter cleaning." })], inputTokens: 1, outputTokens: 1, costUsd: null };
      },
    };
    await answerConversation(await requested(conversationId), { model });
    expect(calls).toBe(1);
    expect((await runsOf(conversationId))[0]).toMatchObject({ outcome: "cancelled" });
    expect(await shown(conversationId)).toEqual([]);
    expect(await owner.lead.findMany({ where: { conversationId }, select: { contactPhone: true, need: true } })).toEqual([{ contactPhone: "+13125550101", need: "Gutter cleaning." }]);
  });
});

// Done when 4.
describe("the fallback model", () => {
  it("answers when the first model is slow or fails on its server, and the visitor sees no error", async () => {
    const first = slow("fake:first");
    const second = createFakeLanguageModel({ id: "fake:second" });
    second.write({ text: "We clean windows." }, { text: "Yes, also on Sunday." });
    const { conversationId, visitorHash } = await write("Do you clean windows?");
    await answerConversation(await requested(conversationId), { model: first, fallback: second });
    expect(first.timeouts).toEqual([FALLBACK_AFTER_MS]);
    expect(await shown(conversationId)).toEqual(["We clean windows."]);
    // The call that timed out may be billed: it counts the cost held for a step (review of #686).
    expect((await runsOf(conversationId))[0]).toMatchObject({ outcome: "replied", model: "fake:second", error: null, costMicros: BigInt(Math.round(STEP_COST_HOLD_USD * MICROS_PER_USD)) });

    // The conversation stays with the model that answered it.
    await write("On Sunday too?", visitorHash);
    await answerConversation(await requested(conversationId), { model: first, fallback: second });
    expect(first.timeouts).toHaveLength(1);
    expect(await shown(conversationId)).toEqual(["We clean windows.", "Yes, also on Sunday."]);

    const failing = createFakeLanguageModel({ id: "fake:failing" });
    failing.failNext("server");
    const third = createFakeLanguageModel({ id: "fake:third" });
    third.write({ text: "Hello!" });
    const other = await write("Hi");
    await answerConversation(await requested(other.conversationId), { model: failing, fallback: third });
    expect(await shown(other.conversationId)).toEqual(["Hello!"]);
  });

  it("calls a person when both fail, and does not fall back for a refusal", async () => {
    const { conversationId } = await write("Anyone there?");
    const second = createFakeLanguageModel({ id: "fake:second" });
    second.failNext("server");
    await answerConversation(await requested(conversationId), { model: slow("fake:first"), fallback: second });
    expect(await shown(conversationId)).toEqual([]);
    expect(await handoffOf(conversationId)).toMatchObject({ reason: "provider_failure" });
    expect((await runsOf(conversationId))[0]).toMatchObject({ outcome: "handed_off", error: "server" });

    const refused = await write("Hello?");
    const first = createFakeLanguageModel({ id: "fake:refusing" });
    first.failNext("refused");
    const unused = createFakeLanguageModel({ id: "fake:unused" });
    await answerConversation(await requested(refused.conversationId), { model: first, fallback: unused });
    expect(unused.requests).toHaveLength(0);
    expect(await handoffOf(refused.conversationId)).toMatchObject({ reason: "provider_failure" });
  });
});

// Review of #686: the inbox asks the server whether AI answers now, for "Return to AI".
describe("Tenant.aiAnswersNow", () => {
  it("is true when the assistant is on, within its hours and below the daily cost, and false otherwise", async () => {
    const answersNow = async () => (await run("{ tenant { aiAnswersNow } }")).data!.tenant.aiAnswersNow;
    expect(await answersNow()).toBe(true);
    await setAgent({ enabled: false });
    expect(await answersNow()).toBe(false);
    await setAgent({ enabled: true, operatingHours: { mode: "closed" } });
    expect(await answersNow()).toBe(false);
    await setAgent({ enabled: true, operatingHours: { mode: "always" } });
    await spent(1);
    expect(await answersNow()).toBe(false);
    await owner.aiRun.deleteMany({ where: { tenantId: company.id, promptVersion: "test" } });
    expect(await answersNow()).toBe(true);
  });
});

describe("the hours of the assistant", () => {
  it("sends conversations to people when AI is switched off or outside its hours", async () => {
    await setAgent({ enabled: false });
    expect((await write("Hi")).status).toBe("human_queued");
    await setAgent({ enabled: true, operatingHours: { mode: "closed" } });
    // The office is open all day, so "when the office is closed" is never.
    expect((await write("Hi")).status).toBe("human_queued");
    await setAgent({ operatingHours: { mode: "open" } });
    expect((await write("Hi")).status).toBe("ai_active");
    await setAgent({ operatingHours: { mode: "own", hours: { weekly: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, exceptions: [] } } });
    expect((await write("Hi")).status).toBe("human_queued");
  });

  it("hands over a conversation that AI has when its hours end, without asking the model", async () => {
    const { conversationId } = await write("Hi");
    await setAgent({ operatingHours: { mode: "closed" } });
    const model = createFakeLanguageModel();
    await answerConversation(await requested(conversationId), { model });
    expect(model.requests).toHaveLength(0);
    expect(await handoffOf(conversationId)).toMatchObject({ reason: "after_hours" });
    expect((await runsOf(conversationId))[0]).toMatchObject({ outcome: "handed_off", error: "after_hours", costMicros: BigInt(0) });
  });

  it("reads open and closed by the hours of a day, and finds the next opening", () => {
    const hours = { weekly: { mon: [{ from: "09:00", to: "12:00" }, { from: "13:00", to: "24:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, exceptions: [] };
    // 2027-01-04 is a Monday.
    const at = (date: string, time: string) => zonedToUtcOrThrow(date, time, ZONE);
    expect(openState(hours, ZONE, at("2027-01-04", "10:00"))).toEqual({ open: true, opensAt: null });
    expect(openState(hours, ZONE, at("2027-01-04", "12:30"))).toEqual({ open: false, opensAt: at("2027-01-04", "13:00") });
    expect(openState(hours, ZONE, at("2027-01-04", "23:59"))).toEqual({ open: true, opensAt: null });
    expect(openState(hours, ZONE, at("2027-01-05", "08:00"))).toEqual({ open: false, opensAt: at("2027-01-11", "09:00") });
    expect(openState({ ...hours, exceptions: [{ date: "2027-01-11", name: "Holiday", hours: [] }] }, ZONE, at("2027-01-05", "08:00")).opensAt).toEqual(at("2027-01-18", "09:00"));
  });
});

describe("the daily cost", () => {
  it("sends conversations to people after 1 US dollar a day, counted from midnight in the company's zone", async () => {
    const before = await write("Hi");
    const yesterday = zonedToUtcOrThrow(dateInZone(new Date(), ZONE), "00:00", ZONE).getTime() - 1;
    await spent(5, new Date(yesterday));
    await spent(0.6);
    expect((await write("Hi")).status).toBe("ai_active");
    await spent(0.4);
    expect((await write("Hi")).status).toBe("human_queued");

    // A conversation that AI has hands over when it answers next.
    const model = createFakeLanguageModel();
    await answerConversation(await requested(before.conversationId), { model });
    expect(model.requests).toHaveLength(0);
    expect(await handoffOf(before.conversationId)).toMatchObject({ reason: "cost_limit" });

    // The test chat stops too, without a run.
    const tried = await run(TRY, { id: agentId, input: {}, messages: [{ fromCustomer: true, body: "Hi" }] });
    expect(tried.data!.aiAgentTry).toEqual({ aiTry: { body: "", handoffReason: "cost_limit" }, errors: [] });
    expect(await owner.aiRun.count({ where: { tenantId: company.id, conversationId: null, promptVersion: { not: "test" } } })).toBe(0);
    await owner.aiRun.deleteMany({ where: { tenantId: company.id, promptVersion: "test" } });
    expect((await write("Hi")).status).toBe("ai_active");
  });
});

/** Today's cost of the company, in micro dollars. */
async function spentTodayMicros(): Promise<bigint> {
  const midnight = zonedToUtcOrThrow(dateInZone(new Date(), ZONE), "00:00", ZONE);
  return (await owner.aiRun.aggregate({ where: { tenantId: company.id, createdAt: { gte: midnight } }, _sum: { costMicros: true } }))._sum.costMicros ?? BigInt(0);
}

/** A model of two steps, a tool and then the text, each costing what a step holds. */
function priced(): LanguageModel {
  let calls = 0;
  const answer = (rest: Partial<ModelAnswer>): ModelAnswer => ({ model: "fake:priced", text: "", toolCalls: [], inputTokens: 1, outputTokens: 1, costUsd: STEP_COST_HOLD_USD, ...rest });
  return {
    id: "fake:priced",
    answer: async () => {
      calls += 1;
      return calls === 1 ? answer({ toolCalls: [call("find_services", {})] }) : answer({ text: "We clean windows." });
    },
  };
}

const LIMIT_MICROS = BigInt(MICROS_PER_USD);
const STEP_MICROS = BigInt(Math.round(STEP_COST_HOLD_USD * MICROS_PER_USD));

describe("the daily cost, while runs spend", () => {
  // Review of #686: the limit was read once before the run, so a run went on spending above it.
  it("is checked again before each call, and a run that would go above it hands over", async () => {
    const { conversationId } = await write("Do you clean windows?");
    // Room for one step, not for two.
    await spent(Number(LIMIT_MICROS - (await spentTodayMicros()) - STEP_MICROS - BigInt(1)) / MICROS_PER_USD);
    const model = priced();
    await answerConversation(await requested(conversationId), { model });
    expect(await shown(conversationId)).toEqual([]);
    expect(await handoffOf(conversationId)).toMatchObject({ reason: "cost_limit" });
    expect((await runsOf(conversationId))[0]).toMatchObject({ outcome: "handed_off", error: "cost_limit", costMicros: STEP_MICROS });
    expect(await owner.aiCostHold.count({ where: { tenantId: company.id } })).toBe(0);
    await owner.aiRun.deleteMany({ where: { tenantId: company.id, promptVersion: "test" } });
  });

  // Review of #686: the job group `ai` runs 10 answers at once per worker; together they stay within the limit.
  it("counts a run that saves its cost and drops its hold at the same moment once, as its hold or as its run", async () => {
    // Review of #686: two sums read one after the other could miss a run that changed in between, by both its hold and
    // its cost, and a new hold would then pass the limit. Many reads beside many such changes all see one total.
    const SWAPS = 40;
    const READS = 200;
    const at = new Date();
    const holds = Array.from({ length: SWAPS }, () => newId());
    await owner.aiCostHold.createMany({ data: holds.map((id) => ({ id, tenantId: company.id, amountMicros: STEP_MICROS, createdAt: at })) });
    const total = () => withTenant(company.id, (tx) => spentToday(tx, ZONE, new Date()));
    const before = await total();
    const runIds: string[] = [];
    const swaps = holds.map((holdId) =>
      withTenant(company.id, async (tx) => {
        const id = newId();
        runIds.push(id);
        await tx.aiCostHold.delete({ where: { id: holdId } });
        await tx.aiRun.create({
          data: { id, tenantId: company.id, aiAgentId: agentId, model: "fake:written", promptVersion: "test", outcome: "replied", inputTokens: 1, outputTokens: 1, costMicros: STEP_MICROS, latencyMs: 1 },
        });
      }),
    );
    const reads = Array.from({ length: READS }, () => total());
    const [seen] = await Promise.all([Promise.all(reads), Promise.all(swaps)]);
    expect(new Set(seen.map(String))).toEqual(new Set([String(before)]));
    // The runs of this test count as yesterday's, for the tests after it.
    await owner.aiRun.updateMany({ where: { id: { in: runIds } }, data: { createdAt: new Date(Date.now() - 2 * DAY_MS) } });
  });

  // #714: a run on a clock in the past, as in the build of a demo copy, still holds its cost on the real clock, so the
  // hold counts until the real COST_HOLD_LIFE_MS has passed.
  it("holds the cost of a run with a clock in the past on the real clock", async () => {
    const { conversationId } = await write("Do you clean windows?");
    const before = Date.now();
    const heldAt: Date[] = [];
    const model: LanguageModel = {
      id: "fake:past",
      answer: async () => {
        const hold = await owner.aiCostHold.findFirst({ where: { tenantId: company.id }, orderBy: { createdAt: "desc" } });
        if (hold) heldAt.push(hold.createdAt);
        return { model: "fake:past", text: "We clean windows.", toolCalls: [], inputTokens: 1, outputTokens: 1, costUsd: 0 };
      },
    };
    await answerConversation(await requested(conversationId), { model, clock: () => before - 2 * DAY_MS });
    expect(heldAt).toHaveLength(1);
    expect(heldAt[0].getTime()).toBeGreaterThanOrEqual(before);
    expect(heldAt[0].getTime() + COST_HOLD_LIFE_MS).toBeGreaterThan(Date.now());
    expect(await owner.aiCostHold.count({ where: { tenantId: company.id } })).toBe(0);
    await owner.aiRun.updateMany({ where: { conversationId }, data: { createdAt: new Date(Date.now() - 2 * DAY_MS) } });
  });

  // Review of #726: the check before the run counts the cost of the real day, not of the day of the run's clock.
  it("checks the cost of today before a run with a clock in the past", async () => {
    const { conversationId } = await write("Do you clean windows?");
    const past = Date.now() - 2 * DAY_MS;
    // The day of the clock is above the limit; today is not.
    await spent(Number(LIMIT_MICROS) / MICROS_PER_USD, new Date(past));
    const model = createFakeLanguageModel();
    model.write({ text: "We clean windows." });
    await answerConversation(await requested(conversationId), { model, clock: () => past });
    expect(await shown(conversationId)).toEqual(["We clean windows."]);
    expect(await owner.handoff.count({ where: { conversationId } })).toBe(0);
    await owner.aiRun.updateMany({ where: { conversationId }, data: { createdAt: new Date(past) } });
  });

  // Review of #726: a run on a clock far from the real one saves its cost on another day, which today's limit never
  // counts. Only the build of a demo copy runs so, and it costs nothing; a run that costs on such a clock is refused.
  it("refuses to save a cost on a clock far from the real one", async () => {
    const { conversationId } = await write("Do you clean windows?");
    const model = createFakeLanguageModel({ costUsd: STEP_COST_HOLD_USD });
    model.write({ text: "We clean windows." });
    const error = vi.spyOn(log, "error");
    await expect(answerConversation(await requested(conversationId), { model, clock: () => Date.now() - 2 * DAY_MS })).rejects.toThrow(REPLAYED_COST_ERROR);
    expect(error).toHaveBeenCalledWith(REPLAYED_COST_ERROR, expect.objectContaining({ conversationId }));
    error.mockRestore();
    expect(await runsOf(conversationId)).toEqual([]);
    // The hold of the refused run stays until it lapses; it would count in the tests after this one.
    await owner.aiCostHold.deleteMany({ where: { tenantId: company.id } });
  });

  it("keeps answers that run at the same time within the limit", async () => {
    const conversations = await Promise.all(Array.from({ length: 10 }, () => write("Do you clean windows?")));
    const events = await Promise.all(conversations.map(({ conversationId }) => requested(conversationId)));
    // Room for five steps: two answers and a half.
    const room = STEP_MICROS * BigInt(5);
    await spent(Number(LIMIT_MICROS - (await spentTodayMicros()) - room) / MICROS_PER_USD);
    await Promise.all(events.map((event) => answerConversation(event, { model: priced() })));
    expect(await spentTodayMicros()).toBeLessThanOrEqual(LIMIT_MICROS);
    const handedOver = await owner.handoff.count({ where: { conversationId: { in: conversations.map((entry) => entry.conversationId) }, reason: "cost_limit" } });
    expect(handedOver).toBeGreaterThanOrEqual(7);
    expect(await owner.aiCostHold.count({ where: { tenantId: company.id } })).toBe(0);
    // Back below the limit for the tests after this one: the runs of this test count as yesterday's.
    await owner.aiRun.deleteMany({ where: { tenantId: company.id, promptVersion: "test" } });
    await owner.aiRun.updateMany({ where: { conversationId: { in: conversations.map((entry) => entry.conversationId) } }, data: { createdAt: new Date(Date.now() - 2 * DAY_MS) } });
  });
});

describe("aiAgentTry", () => {
  it("hands over with the reason of request_person, and saves no request", async () => {
    fake.model.write(
      { toolCalls: [call("save_request", { phone: "+1 312 555 0100", need: "Test" }), call("request_person", { reason: "requested", summary: "Wants a person." })] },
      { text: "A person answers you." },
    );
    const leads = await owner.lead.count({ where: { tenantId: company.id } });
    const tried = await run(TRY, { id: agentId, input: {}, messages: [{ fromCustomer: true, body: "A person, please" }] });
    expect(tried.data!.aiAgentTry).toEqual({ aiTry: { body: "A person answers you.", handoffReason: "requested" }, errors: [] });
    expect(await owner.lead.count({ where: { tenantId: company.id } })).toBe(leads);
    // The model reads that the request was saved, as in a conversation, while nothing was written.
    const toolResults = fake.model.requests.at(-1)!.messages.filter((message) => message.role === "tool");
    expect(toolResults.map((message) => ("result" in message ? JSON.parse(message.result) : null))).toEqual([{ saved: true }, expect.objectContaining({ handedOver: true })]);
  });
});
