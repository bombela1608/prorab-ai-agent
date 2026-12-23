import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { AI_RUN_REQUESTED } from "@/modules/conversations/rules";
import type { ProposalCard } from "@/modules/conversations/proposal";
import { askForPerson, confirmWidgetProposal, listWidgetMessages, sendWidgetMessage, startWidgetSession } from "@/modules/conversations/widget";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { APPOINTMENT, HOLD_EXPIRED, mustTransition } from "@/platform/transitions";
import { DAY_MS, MINUTE_MS } from "@/platform/time/units";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";
import { createFakeLanguageModel } from "../model/fake";
import { CHAT_HOLDS_PER_COMPANY } from "../rules";
import { answerConversation } from "./answer";

// PILOT-B3.6 (#442): propose_booking holds a time and shows the card; its button books through bookOnline. Fake models
// only; no request leaves, and no message goes to the customer outside the chat.

const fake = vi.hoisted(() => ({ model: null as unknown as ReturnType<typeof import("../model/fake").createFakeLanguageModel> }));
vi.mock("../model/select", async () => {
  const { createFakeLanguageModel: create } = await import("../model/fake");
  fake.model = create();
  return { languageModels: () => ({ main: fake.model, fallback: null }) };
});

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const WIDGET = "http://widget.localhost:3000";
const DAY = [{ from: "08:00", to: "18:00" }];
const ADDRESS = { line1: "1 Main St", city: "Chicago", region: "IL", postalCode: "60601" };

const AGENT_SAVE = "mutation($id: ID!, $input: AiAgentInput!) { aiAgentSave(id: $id, input: $input) { errors { code } } }";
const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { id publicKey } errors { code } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const ACCEPT = "mutation($id: ID!) { conversationAccept(id: $id) { errors { code } } }";
const TRY = `mutation($id: ID!, $input: AiAgentInput!, $messages: [AiTryMessage!]!) {
  aiAgentTry(id: $id, input: $input, messages: $messages) { aiTry { body proposal { action state services startsAt timeZone address price { amount currency } missing } } errors { code } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let key: string;
let agentId: string;
let windowsId: string;
let freeCheckId: string;
let employeeId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const call = (name: string, args: Record<string, unknown> = {}) => ({ id: `call-${newId()}`, name, arguments: args });

let nextIp = 1;
function request(path: string, init: { token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": `203.0.113.${(nextIp++ % 250) + 1}` };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  return new Request(`${WIDGET}${path}`, { method: init.body === undefined ? "GET" : "POST", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
}

/** A start tomorrow, in the company's time, a free time of its day. */
const tomorrowAt = (time: string) => zonedToUtcOrThrow(dateInZone(new Date(Date.now() + DAY_MS), ZONE), time, ZONE);

/** A visitor opens the chat and writes. */
async function visitor(body = "I need my windows cleaned") {
  const started = await startWidgetSession(request("/widget/sessions", { body: { public_key: key } }));
  const token = ((await started.json()) as { session_token: string }).session_token;
  const sent = await sendWidgetMessage(request("/widget/messages", { token, body: { client_id: newId(), body } }));
  const message = (await sent.json()) as { id: string };
  const { conversationId } = await owner.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true } });
  return { token, conversationId };
}

async function requested(conversationId: string): Promise<DomainEvent> {
  const row = await owner.outboxEvent.findFirstOrThrow({ where: { eventType: AI_RUN_REQUESTED, entityId: conversationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
  return { id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data };
}

/** AI answers the visitor with a card for this start. */
async function proposed(conversationId: string, startsAt: Date, args: Record<string, unknown> = {}) {
  const model = createFakeLanguageModel();
  model.write({ toolCalls: [call("propose_booking", { serviceIds: [windowsId], startsAt: startsAt.toISOString(), address: ADDRESS, ...args })] }, { text: "Here is your card. Press the button to book." });
  const event = await requested(conversationId);
  // The run answers the turn of now, as the request of each new message does.
  const { aiTurn } = await owner.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { aiTurn: true } });
  await answerConversation({ ...event, data: { ...event.data, turn: aiTurn } }, { model });
  const runs = await owner.aiRun.findMany({ where: { conversationId }, include: { toolCalls: true }, orderBy: { createdAt: "desc" }, take: 1 });
  const card = await owner.message.findFirst({ where: { conversationId, kind: "proposal" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return { card, data: card?.data as unknown as ProposalCard | undefined, toolCall: runs[0].toolCalls[0] };
}

async function confirm(token: string, proposalId: string, body: Record<string, unknown> = { name: "Vera Visitor", phone: "+1 312 555 0101" }, now?: Date) {
  const answer = await confirmWidgetProposal(request(`/widget/proposals/${proposalId}/confirm`, { token, body }), proposalId, now);
  return { status: answer.status, body: (await answer.json()) as Record<string, unknown> & { proposal?: Record<string, unknown> } };
}

const customers = () => owner.customer.count({ where: { tenantId: company.id } });
const status = async (conversationId: string) => (await owner.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { status: true } })).status;

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Bea Booking");
  company = await createStaffCompany(owner, founder);
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  await owner.location.updateMany({
    where: { tenantId: company.id },
    data: { timeZone: ZONE, businessHours: { weekly: { mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY }, exceptions: [] } },
  });
  employeeId = newId();
  await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: "Wes Washer" } });
  const widget = (await run(WIDGET_SAVE, { input: { name: "Website", allowedOrigins: ["https://www.example.com"] } })).data!.widgetSave.channelAccount;
  key = widget.publicKey;
  agentId = (await run("{ aiAgents { id } }")).data!.aiAgents[0].id;
  expect((await run(AGENT_SAVE, { id: agentId, input: { enabled: true } })).data!.aiAgentSave.errors).toEqual([]);
  const service = async (name: string, amount: string) =>
    (await run(SERVICE, { input: { kind: "SERVICE", name, unit: "visit", durationMinutes: 60, price: { amount, currency: "USD" } } })).data!.catalogItemSave.catalogItem.id as string;
  windowsId = await service("Window cleaning", "12000");
  freeCheckId = await service("Free check", "0");
});

describe("propose_booking", () => {
  // Done when 9.
  it("holds the time at the visitor's address without a customer, and leaves no address after the hold ends", async () => {
    const before = await customers();
    const { conversationId, token } = await visitor();
    const { card, data, toolCall } = await proposed(conversationId, tomorrowAt("09:00"));
    expect(toolCall.result).toMatchObject({ proposed: true, services: ["Window cleaning"], time: "09:00", price: "120.00 USD", held: true, address: "1 Main St, Chicago, IL 60601" });
    const visit = await owner.appointment.findUniqueOrThrow({ where: { id: data!.appointmentId! } });
    expect(visit).toMatchObject({ status: "held", orderId: null, addressId: null, conversationId, heldAddress: { ...ADDRESS, line2: null, country: "US" } });
    expect(await customers()).toBe(before);
    const listed = (await (await listWidgetMessages(request("/widget/messages", { token }))).json()) as { data: { author: string; body: string; proposal?: Record<string, unknown> }[] };
    expect(listed.data.map((message) => message.body)).toEqual(["I need my windows cleaned", "Here is your card.", "Press the button to book.", ""]);
    expect(listed.data.at(-1)!.proposal).toEqual({
      id: card!.id,
      action: "book",
      state: "open",
      services: ["Window cleaning"],
      starts_at: tomorrowAt("09:00").toISOString(),
      time_zone: ZONE,
      address: "1 Main St, Chicago, IL 60601",
      price: { amount: "12000", currency: "USD" },
      hold_expires_at: visit.holdExpiresAt!.toISOString(),
      missing: ["name", "phone"],
    });

    // The hold ends: the address goes with it, and the card says so.
    const later = new Date(visit.holdExpiresAt!.getTime() + MINUTE_MS);
    await withTenant(company.id, (tx) => mustTransition({ tx, tenantId: company.id, actor: { type: "system", id: null }, requestId: newId(), now: later, can: () => true }, { workflow: APPOINTMENT, id: visit.id }, HOLD_EXPIRED));
    expect(await owner.appointment.findUniqueOrThrow({ where: { id: visit.id } })).toMatchObject({ status: "cancelled", heldAddress: null });
    expect(await customers()).toBe(before);
    expect((await confirm(token, card!.id, undefined, later)).body).toMatchObject({ reason: "expired" });
  });

  it("holds one time per conversation: a newer card ends the older one", async () => {
    const { conversationId } = await visitor();
    const first = await proposed(conversationId, tomorrowAt("10:00"));
    await owner.message.create({ data: { id: newId(), tenantId: company.id, conversationId, authorType: "customer", channel: "web", body: "Later, please", deliveryState: "delivered" } });
    // The new message is a new turn, as addMessage makes it: a request of the old turn would be a redelivery (#703).
    await owner.conversation.update({ where: { id: conversationId }, data: { status: "ai_active", aiTurn: { increment: 1 } } });
    const second = await proposed(conversationId, tomorrowAt("11:00"));
    expect(await owner.appointment.findUniqueOrThrow({ where: { id: first.data!.appointmentId! } })).toMatchObject({ status: "cancelled", heldAddress: null });
    expect((await owner.message.findUniqueOrThrow({ where: { id: first.card!.id } })).data).toMatchObject({ state: "expired" });
    expect(second.data).toMatchObject({ state: "open", appointmentId: expect.any(String) });
  });

  it("refuses a price on request and a time too soon, so the model tries again", async () => {
    const { conversationId } = await visitor();
    const model = createFakeLanguageModel();
    model.write(
      { toolCalls: [call("propose_booking", { serviceIds: [freeCheckId], startsAt: tomorrowAt("12:00").toISOString(), address: ADDRESS }), call("propose_booking", { serviceIds: [windowsId], startsAt: new Date(Date.now() + 30 * MINUTE_MS).toISOString(), address: ADDRESS }), call("propose_booking", { serviceIds: [windowsId], startsAt: tomorrowAt("12:00").toISOString() })] },
      { text: "Which time suits you?" },
    );
    await answerConversation(await requested(conversationId), { model });
    const [saved] = await owner.aiRun.findMany({ where: { conversationId }, include: { toolCalls: { orderBy: { position: "asc" } } } });
    expect(saved.toolCalls.map((row) => row.error)).toEqual([
      "Free check has its price on request and cannot be booked in the chat. Save the request or call a person.",
      "Times can be booked from 2 hours to 60 days from now. Use find_times.",
      "The visit is at the customer's address. Ask for street, city, state and postal code, and give them as address.",
    ]);
    expect(await owner.message.count({ where: { conversationId, kind: "proposal" } })).toBe(0);
  });
});

describe("the button of the card", () => {
  // Done when 10 and 7.
  it("books exactly what the card shows after an answer of AI, once, also when pressed twice and in two windows", async () => {
    const before = await customers();
    const { conversationId, token } = await visitor();
    const { card, data } = await proposed(conversationId, tomorrowAt("13:00"));
    const [first, second] = await Promise.all([confirm(token, card!.id), confirm(token, card!.id)]);
    expect(first.status).toBe(200);
    expect(second.body).toEqual(first.body);
    const again = await confirm(token, card!.id);
    expect(again.body).toEqual(first.body);
    expect(first.body).toMatchObject({ author: "system", proposal: { id: card!.id, state: "booked", order_number: expect.stringMatching(/^SO-/), services: ["Window cleaning"], missing: [] } });

    const orders = await owner.salesOrder.findMany({ where: { conversationId }, include: { lines: true, appointments: true, customer: { include: { contacts: true, addresses: true } } } });
    expect(orders).toHaveLength(1);
    const [order] = orders;
    expect(order).toMatchObject({ status: "confirmed", total: BigInt(12000) });
    expect(order.lines.map((line) => line.catalogItemId)).toEqual([windowsId]);
    expect(order.appointments).toEqual([expect.objectContaining({ id: data!.appointmentId, status: "scheduled", heldAddress: null, addressId: order.customer.addresses[0].id, startsAt: tomorrowAt("13:00") })]);
    expect(order.customer).toMatchObject({ displayName: "Vera Visitor", contacts: [expect.objectContaining({ kind: "phone", valueNormalized: "+13125550101" })] });
    expect(await customers()).toBe(before + 1);
    expect(await status(conversationId)).toBe("resolved");
  });

  it("books while a person has the conversation, and the button for a person hands over", async () => {
    const { conversationId, token } = await visitor();
    const { card } = await proposed(conversationId, tomorrowAt("14:00"));
    expect((await askForPerson(request("/widget/person", { token, body: {} }))).status).toBe(200);
    expect(await status(conversationId)).toBe("human_queued");
    expect((await run(ACCEPT, { id: conversationId })).data!.conversationAccept.errors).toEqual([]);
    const booked = await confirm(token, card!.id);
    expect(booked.status).toBe(200);
    expect(await status(conversationId)).toBe("human_active");
    expect(await owner.salesOrder.count({ where: { conversationId, status: "confirmed" } })).toBe(1);
  });

  // Done when 11.
  it("makes a new customer for the phone of a known one without a code, and asks the office to merge them", async () => {
    const knownId = newId();
    await owner.customer.create({ data: { id: knownId, tenantId: company.id, kind: "person", displayName: "Kim Known" } });
    await owner.customerContact.create({ data: { id: newId(), tenantId: company.id, customerId: knownId, kind: "phone", value: "+13125550199", valueNormalized: "+13125550199", isPrimary: true } });
    const known = await owner.customer.findUniqueOrThrow({ where: { id: knownId }, include: { contacts: true, addresses: true } });

    const { conversationId, token } = await visitor();
    const { card } = await proposed(conversationId, tomorrowAt("15:00"));
    const booked = await confirm(token, card!.id, { name: "Kim Other", phone: "(312) 555-0199" });
    expect(booked.status).toBe(200);
    // The visitor is not told that the phone is known.
    expect(JSON.stringify(booked.body)).not.toContain("Kim Known");

    const [order] = await owner.salesOrder.findMany({ where: { conversationId } });
    expect(order.customerId).not.toBe(knownId);
    expect(await owner.customer.findUniqueOrThrow({ where: { id: knownId }, include: { contacts: true, addresses: true } })).toEqual(known);
    expect(await owner.salesOrder.count({ where: { customerId: knownId } })).toBe(0);
    const tasks = await owner.task.findMany({ where: { tenantId: company.id, subjectType: "customer", subjectId: order.customerId } });
    expect(tasks.map((task) => task.title)).toEqual(["Check Kim Other: booked in the chat with the phone or email of a known customer. Merge them if they are the same"]);
  });

  it("shows a card without a hold above 5 held times, and says the time is gone at the confirmation", async () => {
    // Free the chats' earlier holds, so this test counts its own.
    await owner.appointment.updateMany({ where: { tenantId: company.id, status: "held" }, data: { holdExpiresAt: new Date(Date.now() - MINUTE_MS) } });
    const day = (hours: number) => zonedToUtcOrThrow(dateInZone(new Date(Date.now() + 2 * DAY_MS), ZONE), `${String(hours).padStart(2, "0")}:00`, ZONE);
    for (let index = 0; index < CHAT_HOLDS_PER_COMPANY; index += 1) {
      const { conversationId } = await visitor();
      expect((await proposed(conversationId, day(8 + index))).data!.appointmentId).not.toBeNull();
    }
    const { conversationId, token } = await visitor();
    const { card, data, toolCall } = await proposed(conversationId, day(15));
    expect(data).toMatchObject({ appointmentId: null, holdExpiresAt: null, state: "open" });
    expect(toolCall.result).toMatchObject({ held: false });

    // Someone else got the time meanwhile: the employee is away then.
    await owner.timeOff.create({ data: { id: newId(), tenantId: company.id, employeeId, kind: "other", startsAt: day(15), endsAt: day(16), decision: "approved" } });
    const gone = await confirm(token, card!.id);
    expect(gone).toMatchObject({ status: 409, body: { reason: "time_gone" } });
    expect((await owner.message.findUniqueOrThrow({ where: { id: card!.id } })).data).toMatchObject({ state: "expired" });
    expect(await owner.salesOrder.count({ where: { conversationId } })).toBe(0);
  });
});

describe("aiAgentTry", () => {
  it("shows the card that the customer would see, without a hold", async () => {
    const held = await owner.appointment.count({ where: { tenantId: company.id } });
    fake.model.write({ toolCalls: [call("propose_booking", { serviceIds: [windowsId], startsAt: tomorrowAt("16:00").toISOString(), address: ADDRESS })] }, { text: "Here is your card." });
    const tried = await run(TRY, { id: agentId, input: {}, messages: [{ fromCustomer: true, body: "Book window cleaning tomorrow at 4 pm" }] });
    expect(tried.data!.aiTry ?? tried.data!.aiAgentTry.aiTry).toEqual({
      body: "Here is your card.",
      proposal: {
        action: "BOOK",
        state: "OPEN",
        services: ["Window cleaning"],
        startsAt: tomorrowAt("16:00").toISOString(),
        timeZone: ZONE,
        address: "1 Main St, Chicago, IL 60601",
        price: { amount: "12000", currency: "USD" },
        missing: ["NAME", "PHONE"],
      },
    });
    expect(await owner.appointment.count({ where: { tenantId: company.id } })).toBe(held);
  });
});
