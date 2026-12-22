import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { executeCommand } from "@/platform/commands";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { fireDueTimers } from "@/platform/transitions/timers";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { deleteOldConversations } from "./retention";
import { REOPEN_WINDOW_HOURS } from "./rules";
import { CRM_NAME_MAX } from "@/modules/crm/rules";
import { resolveConversation } from "./commands";
import { receiveVisitorMessage, requestPerson, saveVisitorContact, visitorContext } from "./visitor";

// PILOT-B1, part conversations: the widget of a company, what a visitor writes, and the inbox of the staff through the
// staff endpoint with a session. The widget endpoints of part 3 run the same visitor commands.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

const WIDGET = "channelAccount { id kind name publicKey allowedOrigins greeting color version }";
const WIDGET_SAVE = `mutation($id: ID, $input: WidgetInput!, $version: Int) { widgetSave(id: $id, input: $input, version: $version) { ${WIDGET} errors { code reason field details } } }`;
const CONVERSATION = "id status version allowedEvents waitingSince visitorName visitorPhone assignee { id } handoff { reason summary acceptedBy { id } } previous { id } customer { id } lead { id need contactPhone source { name } } channel { kind }";
const ONE = `query($id: ID!) { conversation(id: $id) { ${CONVERSATION} } }`;
const LIST = `query($filter: ConversationFilter, $sort: ListSort) { conversations(filter: $filter, sort: $sort) { nodes { id status waitingSince } totalCount } }`;
const MESSAGES = "query($id: ID!) { messages(conversationId: $id) { nodes { body isInternal author { type name } channel delivery } totalCount } }";
const ACCEPT = `mutation($id: ID!) { conversationAccept(id: $id) { conversation { ${CONVERSATION} } errors { code reason } } }`;
const SEND = "mutation($id: ID!, $body: String!) { messageSend(conversationId: $id, body: $body) { message { body author { type } delivery } errors { code reason } } }";
const NOTE = "mutation($id: ID!, $body: String!) { messageAddInternal(conversationId: $id, body: $body) { message { body isInternal } errors { code reason } } }";
const RESOLVE = `mutation($id: ID!) { conversationResolve(id: $id) { conversation { ${CONVERSATION} } errors { code reason } } }`;
const TO_AI = `mutation($id: ID!) { conversationReturnToAi(id: $id) { conversation { status } errors { code reason } } }`;
const SPAM = `mutation($id: ID!) { conversationSpam(id: $id) { conversation { status } errors { code reason } } }`;
const LINK = `mutation($id: ID!, $customerId: ID!) { conversationLinkCustomer(id: $id, customerId: $customerId) { conversation { customer { id } } errors { code reason field } } }`;
const CUSTOMER_SAVE = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";

let founder: TestLogin;
let colleague: TestLogin;
let company: { id: string; slug: string };
let widgetId: string;
const run = (query: string, variables: Record<string, unknown> = {}, login: TestLogin = founder) => staff(company.slug, login.cookie, query, variables);

/** A visitor of the widget, known by the hash of their id. */
const newVisitor = () => `visitor-${newId()}`;

async function visitorDoes<Input>(command: Parameters<typeof executeCommand>[0], input: Input, now = new Date(), tenantId = company.id) {
  return executeCommand(command, visitorContext(tenantId, newId(), now), input, { idempotencyKey: newId() });
}

async function write(visitorHash: string, body: string, clientId = newId(), now = new Date()) {
  const result = await visitorDoes(receiveVisitorMessage, { channelId: widgetId, visitorHash, clientId, body }, now);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value as { conversationId: string; messageId: string; repeated: boolean };
}

beforeAll(async () => {
  founder = await createLogin(owner, "Ines Inbox");
  colleague = await createLogin(owner, "Oskar Ops");
  company = await createStaffCompany(owner, founder);
  await addMember(owner, company.id, colleague, "operations");
  const answer = await run(WIDGET_SAVE, { input: { name: "Website", allowedOrigins: ["https://www.example.com"], greeting: "Hi!", color: "#1a73e8" } });
  expect(answer.data!.widgetSave.errors).toEqual([]);
  widgetId = answer.data!.widgetSave.channelAccount.id;
});

describe("the widget", () => {
  it("gets a key and the lead source Website chat; a second widget is refused", async () => {
    const [widget] = (await run("{ channels { id kind publicKey allowedOrigins greeting color } }")).data!.channels;
    expect(widget).toMatchObject({ id: widgetId, kind: "WEB", allowedOrigins: ["https://www.example.com"], greeting: "Hi!", color: "#1a73e8" });
    expect(widget.publicKey).toMatch(/^wk_[A-Za-z0-9_-]{24}$/);
    const sources = (await run("{ leadSources { name kind } }")).data!.leadSources;
    expect(sources).toContainEqual({ name: "Website chat", kind: "chat" });
    const second = await run(WIDGET_SAVE, { input: { name: "Another", allowedOrigins: [] } });
    expect(second.data!.widgetSave.errors).toEqual([{ code: "GUARD_FAILED", reason: "too_many", field: null, details: { limit: 1 } }]);
  });

  it("accepts only https websites without a path", async () => {
    const answer = await run(WIDGET_SAVE, { id: widgetId, input: { name: "Website", allowedOrigins: ["http://www.example.com", "https://www.example.com/page", "https://shop.example.com/"] } });
    expect(answer.data!.widgetSave.errors.map((error: { field: string[] }) => error.field.join("."))).toEqual(["input.allowedOrigins.0", "input.allowedOrigins.1"]);
    const saved = await run(WIDGET_SAVE, { id: widgetId, input: { name: "Website", allowedOrigins: ["https://www.example.com", "https://shop.example.com/"], greeting: "Hi!", color: "#1a73e8" } });
    expect(saved.data!.widgetSave.channelAccount.allowedOrigins).toEqual(["https://www.example.com", "https://shop.example.com"]);
  });
});

describe("a visitor", () => {
  it("starts a conversation with the first message, which waits for a person because no AI answers yet", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "Do you clean windows on Saturdays?");
    const conversation = (await run(ONE, { id: conversationId })).data!.conversation;
    expect(conversation).toMatchObject({ status: "HUMAN_QUEUED", channel: { kind: "WEB" }, assignee: null });
    expect(conversation.waitingSince).not.toBeNull();
    expect(conversation.allowedEvents).toEqual(["staff_accepted", "staff_resolved", "marked_spam"]);
    const messages = (await run(MESSAGES, { id: conversationId })).data!.messages;
    expect(messages.nodes).toEqual([{ body: "Do you clean windows on Saturdays?", isInternal: false, author: { type: "VISITOR", name: "Visitor" }, channel: "WEB", delivery: "DELIVERED" }]);
  });

  it("sends the same message twice with one client_id, and it is stored once", async () => {
    const visitor = newVisitor();
    const clientId = newId();
    const first = await write(visitor, "Hello", clientId);
    const again = await write(visitor, "Hello", clientId);
    expect(again).toEqual({ ...first, repeated: true });
    expect((await run(MESSAGES, { id: first.conversationId })).data!.messages.totalCount).toBe(1);
  });

  it("keeps no visitor id in the history of the conversation", async () => {
    const { conversationId } = await write(newVisitor(), "Hi");
    const history = await withTenant(company.id, (tx) => tx.stateTransition.findMany({ where: { entityId: conversationId } }), { database: owner });
    expect(history.map((row) => [row.event, row.actorType, row.actorId])).toEqual([
      ["created", "visitor", null],
      ["routed", "visitor", null],
    ]);
  });
});

describe("the inbox", () => {
  it("sorts the waiting conversations by their wait with OLDEST_FIRST", async () => {
    const early = await write(newVisitor(), "First", newId(), new Date(Date.now() - 60_000));
    const late = await write(newVisitor(), "Second");
    const ids = (await run(LIST, { filter: { status: ["HUMAN_QUEUED"] }, sort: "OLDEST_FIRST" })).data!.conversations.nodes.map((node: { id: string }) => node.id);
    expect(ids.indexOf(early.conversationId)).toBeLessThan(ids.indexOf(late.conversationId));
  });

  it("answers a filter id that is not an id with VALIDATION, not with an internal error", async () => {
    for (const filter of [{ assigneeId: "abc" }, { customerId: "abc" }]) {
      expect((await run(LIST, { filter })).errors?.[0].extensions?.code).toBe("VALIDATION");
    }
  });

  it("lets only the assignee answer; another member takes the conversation over", async () => {
    const { conversationId } = await write(newVisitor(), "Is anyone there?");
    const accepted = (await run(ACCEPT, { id: conversationId })).data!.conversationAccept;
    expect(accepted.conversation).toMatchObject({ status: "HUMAN_ACTIVE", waitingSince: null });
    expect((await run(SEND, { id: conversationId, body: "Yes, Ines here." })).data!.messageSend).toEqual({ message: { body: "Yes, Ines here.", author: { type: "MEMBER" }, delivery: "SENT" }, errors: [] });

    const other = (await run(SEND, { id: conversationId, body: "Me too" }, colleague)).data!.messageSend;
    expect(other).toEqual({ message: null, errors: [{ code: "CONFLICT", reason: "taken_by_other" }] });

    const takeover = (await run(ACCEPT, { id: conversationId }, colleague)).data!.conversationAccept;
    expect(takeover.conversation.assignee.id).not.toBe(accepted.conversation.assignee.id);
    expect((await run(SEND, { id: conversationId, body: "Back to me" })).data!.messageSend.errors).toEqual([{ code: "CONFLICT", reason: "taken_by_other" }]);
    expect((await run(SEND, { id: conversationId, body: "Oskar here." }, colleague)).data!.messageSend.errors).toEqual([]);
  });

  it("leaves one assignee when two members accept at the same time, and the other cannot send", async () => {
    const { conversationId } = await write(newVisitor(), "Quick question");
    await Promise.all([run(ACCEPT, { id: conversationId }), run(ACCEPT, { id: conversationId }, colleague)]);
    const sent = await Promise.all([run(SEND, { id: conversationId, body: "A" }), run(SEND, { id: conversationId, body: "B" }, colleague)]);
    const outcomes = sent.map((answer) => answer.data!.messageSend.errors.length).sort();
    expect(outcomes).toEqual([0, 1]);
    expect((await run(ONE, { id: conversationId })).data!.conversation.assignee).not.toBeNull();
  });

  it("keeps internal notes in the staff schema, without moving the last message", async () => {
    const { conversationId } = await write(newVisitor(), "Price?");
    const before = await owner.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    expect((await run(NOTE, { id: conversationId, body: "Regular customer" })).data!.messageAddInternal).toEqual({ message: { body: "Regular customer", isInternal: true }, errors: [] });
    const after = await owner.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    expect(after.lastMessageAt).toEqual(before.lastMessageAt);
    expect((await run(MESSAGES, { id: conversationId })).data!.messages.nodes[0]).toMatchObject({ body: "Regular customer", isInternal: true });
  });

  it("cannot return a conversation to AI before AI exists", async () => {
    const { conversationId } = await write(newVisitor(), "Hi");
    await run(ACCEPT, { id: conversationId });
    expect((await run(TO_AI, { id: conversationId })).data!.conversationReturnToAi.errors).toEqual([{ code: "GUARD_FAILED", reason: "ai_off" }]);
  });

  it("links a conversation to a customer of the company", async () => {
    const { conversationId } = await write(newVisitor(), "Hi");
    const customerId = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Chat Customer" } })).data!.customerSave.customer.id;
    expect((await run(LINK, { id: conversationId, customerId })).data!.conversationLinkCustomer).toEqual({ conversation: { customer: { id: customerId } }, errors: [] });
    expect((await run(LINK, { id: conversationId, customerId: newId() })).data!.conversationLinkCustomer.errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["customerId"] }]);
  });

  it("links only a customer in the range of the member, as customers lists them", async () => {
    const { conversationId } = await write(newVisitor(), "Hi again");
    const othersCustomer = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Founder's Customer" } })).data!.customerSave.customer.id;
    // Operations sees only its own customers in this company for this test.
    const role = await owner.role.findFirstOrThrow({ where: { tenantId: company.id, key: "operations" } });
    const narrowed = await owner.rolePermission.updateMany({ where: { tenantId: company.id, roleId: role.id, permission: "customer.read" }, data: { scope: "own" } });
    expect(narrowed.count).toBe(1);
    try {
      expect((await run(LINK, { id: conversationId, customerId: othersCustomer }, colleague)).data!.conversationLinkCustomer.errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["customerId"] }]);
    } finally {
      await owner.rolePermission.updateMany({ where: { tenantId: company.id, roleId: role.id, permission: "customer.read" }, data: { scope: "all" } });
    }
    expect((await owner.conversation.findUniqueOrThrow({ where: { id: conversationId } })).customerId).toBeNull();
  });
});

describe("a conversation resolved twice", () => {
  it("is closed by the window of the last resolve, not by the timer of an earlier one", async () => {
    const hour = 3_600_000;
    const visitor = newVisitor();
    const start = Date.now();
    const { conversationId } = await write(visitor, "Need help", newId(), new Date(start));
    const membershipId = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, userId: founder.userId } })).id;
    const asMember = (now: Date) => ({ ...visitorContext(company.id, newId(), now), actor: { type: "member" as const, id: membershipId }, can: () => true });
    const resolve = (now: Date) => executeCommand(resolveConversation, asMember(now), { id: conversationId }, { idempotencyKey: newId() });
    expect((await resolve(new Date(start))).ok).toBe(true);
    // The visitor asks for a person without a message, and the conversation is resolved again 70 hours after the first.
    expect((await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor }, new Date(start + 60 * hour))).ok).toBe(true);
    expect((await resolve(new Date(start + 70 * hour))).ok).toBe(true);

    await fireDueTimers(new Date(start + (REOPEN_WINDOW_HOURS + 1) * hour), { tenantId: company.id });
    expect((await owner.conversation.findUniqueOrThrow({ where: { id: conversationId } })).status).toBe("resolved");
    await fireDueTimers(new Date(start + (70 + REOPEN_WINDOW_HOURS + 1) * hour), { tenantId: company.id });
    expect((await owner.conversation.findUniqueOrThrow({ where: { id: conversationId } })).status).toBe("closed");
  });
});

describe("the same message sent twice at once", () => {
  it("is stored once in one conversation, and the other request is told it repeats", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const visitor = newVisitor();
      const clientId = newId();
      const results = await Promise.all([0, 1, 2].map(() => visitorDoes(receiveVisitorMessage, { channelId: widgetId, visitorHash: visitor, clientId, body: "First words" })));
      expect(results.map((result) => result.ok)).toEqual([true, true, true]);
      expect(results.filter((result) => result.ok && !(result.value as { repeated: boolean }).repeated)).toHaveLength(1);
      expect(await owner.conversation.count({ where: { visitorTokenHash: visitor } })).toBe(1);
      expect(await owner.message.count({ where: { clientId } })).toBe(1);
    }
  });
});

describe("the contact of a visitor", () => {
  it("refuses a name longer than the name of a lead may be, since the lead takes it", async () => {
    const visitor = newVisitor();
    await write(visitor, "Hi");
    const tooLong = await visitorDoes(saveVisitorContact, { channelId: widgetId, visitorHash: visitor, name: "N".repeat(CRM_NAME_MAX + 1) });
    expect(tooLong).toMatchObject({ ok: false, errors: [{ code: "VALIDATION", reason: "too_long", field: ["name"] }] });
    expect((await visitorDoes(saveVisitorContact, { channelId: widgetId, visitorHash: visitor, name: "N".repeat(CRM_NAME_MAX) })).ok).toBe(true);
  });
});

describe("resolving", () => {
  it("makes one lead of a visitor who left a phone, with the first message as the need", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "My sink leaks.");
    const contact = await visitorDoes(saveVisitorContact, { channelId: widgetId, visitorHash: visitor, name: "Pat", phone: "(415) 555-0134" });
    expect(contact.ok).toBe(true);
    const resolved = (await run(RESOLVE, { id: conversationId })).data!.conversationResolve.conversation;
    expect(resolved).toMatchObject({ status: "RESOLVED", visitorName: "Pat", visitorPhone: "+14155550134", lead: { need: "My sink leaks.", contactPhone: "+14155550134", source: { name: "Website chat" } } });

    await write(visitor, "And the tap too.");
    expect((await run(ONE, { id: conversationId })).data!.conversation.status).toBe("HUMAN_QUEUED");
    expect((await run(RESOLVE, { id: conversationId })).data!.conversationResolve.errors).toEqual([]);
    expect(await owner.lead.count({ where: { conversationId } })).toBe(1);
  });

  it("makes no lead without a phone or email", async () => {
    const { conversationId } = await write(newVisitor(), "Just looking");
    expect((await run(RESOLVE, { id: conversationId })).data!.conversationResolve.conversation.lead).toBeNull();
  });

  it("closes a resolved conversation after 72 hours; the next message starts a new one with the customer", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "Hello");
    const customerId = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Returning Customer" } })).data!.customerSave.customer.id;
    await run(LINK, { id: conversationId, customerId });
    await run(RESOLVE, { id: conversationId });

    await fireDueTimers(new Date(Date.now() + (REOPEN_WINDOW_HOURS - 1) * 3_600_000), { tenantId: company.id });
    expect((await run(ONE, { id: conversationId })).data!.conversation.status).toBe("RESOLVED");
    const later = new Date(Date.now() + (REOPEN_WINDOW_HOURS + 1) * 3_600_000);
    await fireDueTimers(later, { tenantId: company.id });
    expect((await run(ONE, { id: conversationId })).data!.conversation.status).toBe("CLOSED");

    const next = await write(visitor, "Me again", newId(), later);
    expect(next.conversationId).not.toBe(conversationId);
    expect((await run(ONE, { id: next.conversationId })).data!.conversation).toMatchObject({ previous: { id: conversationId }, customer: { id: customerId } });
  });

  it("does not close a conversation by the timer of an earlier resolve, after a newer message", async () => {
    const visitor = newVisitor();
    const start = Date.now();
    const { conversationId } = await write(visitor, "Hello", newId(), new Date(start));
    await run(RESOLVE, { id: conversationId });
    await write(visitor, "One more thing", newId(), new Date(start + 48 * 3_600_000));
    await run(RESOLVE, { id: conversationId });
    await fireDueTimers(new Date(start + (REOPEN_WINDOW_HOURS + 1) * 3_600_000), { tenantId: company.id });
    expect((await run(ONE, { id: conversationId })).data!.conversation.status).toBe("RESOLVED");
  });
});

// #562: a message in the conversation of a lead is activity of the lead; another conversation changes no lead.
describe("the last activity of the lead of a conversation", () => {
  it("moves with each message in its conversation, of the visitor and of staff, and never back", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "Need a quote for a deck.");
    const sourceId = (await run("{ leadSources { id } }")).data!.leadSources[0].id as string;
    const lead = (await run("mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } } }", { input: { sourceId, contactName: "Dee", conversationId } })).data!.leadSave.lead.id as string;
    const old = new Date(Date.now() - 5 * 86_400_000);
    const activity = async () => (await owner.lead.findUniqueOrThrow({ where: { id: lead } })).lastActivityAt;
    const age = () => owner.lead.update({ where: { id: lead }, data: { lastActivityAt: old } });

    await age();
    const later = new Date(Date.now() + 60_000);
    await write(visitor, "Any news?", newId(), later);
    expect(await activity()).toEqual(later);
    // A message with an earlier time does not move it back.
    expect((await run(NOTE, { id: conversationId, body: "Call her back." })).data!.messageAddInternal.errors).toEqual([]);
    expect(await activity()).toEqual(later);

    await age();
    const other = await write(newVisitor(), "Another question");
    expect(other.conversationId).not.toBe(conversationId);
    expect(await activity()).toEqual(old);
    expect((await run(NOTE, { id: conversationId, body: "Waiting for her photos." })).data!.messageAddInternal.errors).toEqual([]);
    expect((await activity()).getTime()).toBeGreaterThan(old.getTime());
  });
});

// #562: the migration fills last_activity_at of the leads that exist, in one statement. Run here on one company.
describe("the migration of the last activity", () => {
  it("takes the latest of the lead's change, its notes, its tasks and the messages of its conversation", async () => {
    const sql = readFileSync("prisma/migrations/20261223140000_lead_last_activity/migration.sql", "utf8");
    const update = sql.slice(sql.indexOf('UPDATE "lead" l'), sql.indexOf(";", sql.indexOf('UPDATE "lead" l')));
    expect(update).toContain('WHERE l0."id" = l."id"');
    const fill = () => owner.$executeRawUnsafe(`${update} AND l."tenant_id" = '${company.id}'::uuid`);

    const sourceId = (await run("{ leadSources { id } }")).data!.leadSources[0].id as string;
    const save = async (contactName: string, conversationId?: string) =>
      (await run("mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } } }", { input: { sourceId, contactName, conversationId } })).data!.leadSave.lead.id as string;
    const day = (days: number) => new Date(Date.UTC(2026, 0, days));
    const quiet = await save("Quiet");
    const noted = await save("Noted");
    const tasked = await save("Tasked");
    const { conversationId } = await write(newVisitor(), "Hello there");
    const chatted = await save("Chatted", conversationId);
    for (const id of [quiet, noted, tasked, chatted]) await owner.lead.update({ where: { id }, data: { updatedAt: day(1), lastActivityAt: day(30) } });
    const author = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id } })).id;
    const stamps = { tenantId: company.id, createdAt: day(5), updatedAt: day(5) };
    await owner.note.create({ data: { id: newId(), subjectType: "lead", subjectId: noted, authorMembershipId: author, body: "Called", ...stamps } });
    await owner.task.create({ data: { id: newId(), subjectType: "lead", subjectId: tasked, title: "Call", createdByType: "system", ...stamps, doneAt: day(7) } });
    await owner.message.updateMany({ where: { conversationId }, data: { createdAt: day(9) } });

    await fill();
    const after = new Map((await owner.lead.findMany({ where: { id: { in: [quiet, noted, tasked, chatted] } } })).map((row) => [row.id, row.lastActivityAt]));
    expect(after.get(quiet)).toEqual(day(1));
    expect(after.get(noted)).toEqual(day(5));
    expect(after.get(tasked)).toEqual(day(7));
    expect(after.get(chatted)).toEqual(day(9));
  });
});

describe("a lead made from a conversation (#164)", () => {
  const LEAD_SAVE = "mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } errors { code reason field } } }";
  const sourceId = async (login: TestLogin = founder) => (await run("{ leadSources { id kind } }", {}, login)).data!.leadSources[0].id as string;

  it("belongs to the conversation, which has at most one: a second is refused and names the first", async () => {
    const { conversationId } = await write(newVisitor(), "Need a quote for a fence.");
    const input = { sourceId: await sourceId(), contactName: "Fay", conversationId };
    const first = (await run(LEAD_SAVE, { input })).data!.leadSave;
    expect(first.errors).toEqual([]);
    expect((await run(ONE, { id: conversationId })).data!.conversation.lead).toMatchObject({ id: first.lead.id });

    const second = (await run(LEAD_SAVE, { input })).data!.leadSave;
    expect(second.errors).toEqual([{ code: "CONFLICT", reason: "conversation_has_lead", field: ["input", "conversationId"] }]);
    expect(second.lead).toEqual({ id: first.lead.id });
    expect(await owner.lead.count({ where: { conversationId } })).toBe(1);
  });

  it("links only a conversation the person may read", async () => {
    const specialist = await createLogin(owner, "Sid Special");
    await addMember(owner, company.id, specialist, "specialist");
    const { conversationId } = await write(newVisitor(), "Is anyone there?");
    const answer = (await run(LEAD_SAVE, { input: { sourceId: await sourceId(specialist), contactName: "Gus", conversationId } }, specialist)).data!.leadSave;
    expect(answer.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "conversationId"] }]);
    expect(await owner.lead.count({ where: { conversationId } })).toBe(0);
  });
});

describe("spam", () => {
  it("closes the conversation and refuses later messages of the same visitor", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "Buy cheap watches");
    expect((await run(SPAM, { id: conversationId })).data!.conversationSpam).toEqual({ conversation: { status: "CLOSED" }, errors: [] });
    const again = await visitorDoes(receiveVisitorMessage, { channelId: widgetId, visitorHash: visitor, clientId: newId(), body: "Hello?" });
    expect(again).toEqual({ ok: false, errors: [{ code: "FORBIDDEN", reason: "spam", message: expect.any(String) }] });
  });
});

describe("asking for a person", () => {
  it("creates the conversation before the first message, and after a resolve puts it in the queue with a handoff", async () => {
    const visitor = newVisitor();
    const asked = await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor });
    expect(asked.ok).toBe(true);
    const conversationId = (asked as { value: { conversationId: string } }).value.conversationId;
    expect((await run(ONE, { id: conversationId })).data!.conversation.status).toBe("HUMAN_QUEUED");
    const repeated = await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor });
    expect(repeated).toEqual({ ok: true, value: { conversationId } });

    await write(visitor, "Please call me back");
    await run(RESOLVE, { id: conversationId });
    await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor });
    const conversation = (await run(ONE, { id: conversationId })).data!.conversation;
    expect(conversation).toMatchObject({ status: "HUMAN_QUEUED", handoff: { reason: "requested", summary: "Please call me back", acceptedBy: null } });
    const accepted = (await run(ACCEPT, { id: conversationId })).data!.conversationAccept.conversation;
    expect(accepted.handoff.acceptedBy.id).toBe(accepted.assignee.id);
  });
});

describe("handoffs, leads and the previous conversation (#105)", () => {
  const HANDOFFS = (conversationId: string) => owner.handoff.findMany({ where: { conversationId }, orderBy: { requestedAt: "asc" } });
  const contact = (visitorHash: string, fields: { name?: string; phone?: string; email?: string }, now = new Date()) =>
    visitorDoes(saveVisitorContact, { channelId: widgetId, visitorHash, ...fields }, now);

  it("makes a handoff with the reason requested when a person is asked for before any message", async () => {
    const asked = await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: newVisitor() });
    const { conversationId } = (asked as { value: { conversationId: string } }).value;
    expect(await HANDOFFS(conversationId)).toMatchObject([{ reason: "requested", acceptedAt: null, closedAt: null }]);
    // A first message routed to a person is no request for one.
    const written = await write(newVisitor(), "Hello there");
    expect(await HANDOFFS(written.conversationId)).toEqual([]);
  });

  it("closes an open handoff when the conversation is resolved or marked as spam unaccepted; the next request makes a new one", async () => {
    const visitor = newVisitor();
    const { conversationId } = (await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor }) as { value: { conversationId: string } }).value;
    await write(visitor, "Anyone?");
    expect((await run(RESOLVE, { id: conversationId })).data!.conversationResolve.errors).toEqual([]);
    const [first] = await HANDOFFS(conversationId);
    expect(first.closedAt).not.toBeNull();
    expect(first.acceptedAt).toBeNull();

    expect((await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor }, new Date(Date.now() + 1000))).ok).toBe(true);
    const both = await HANDOFFS(conversationId);
    expect(both).toHaveLength(2);
    expect(both[1]).toMatchObject({ reason: "requested", acceptedAt: null, closedAt: null });
    expect(both[1].requestedAt.getTime()).toBeGreaterThan(first.requestedAt.getTime());

    expect((await run(SPAM, { id: conversationId })).data!.conversationSpam.errors).toEqual([]);
    expect((await HANDOFFS(conversationId)).every((handoff) => handoff.closedAt !== null)).toBe(true);
  });

  it("closes a handoff left open by a resolved conversation when a person is asked for again (#535)", async () => {
    const visitor = newVisitor();
    const { conversationId } = (await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor }) as { value: { conversationId: string } }).value;
    await write(visitor, "Anyone?");
    expect((await run(RESOLVE, { id: conversationId })).data!.conversationResolve.errors).toEqual([]);
    // As in production before #105: the data step of the migration saw no rows, so the handoff stayed open.
    await owner.handoff.updateMany({ where: { conversationId }, data: { closedAt: null } });

    expect((await visitorDoes(requestPerson, { channelId: widgetId, visitorHash: visitor }, new Date(Date.now() + 1000))).ok).toBe(true);
    const [stale, fresh] = await HANDOFFS(conversationId);
    expect(stale.closedAt).not.toBeNull();
    expect(fresh).toMatchObject({ reason: "requested", acceptedAt: null, closedAt: null });
    expect(fresh.requestedAt.getTime()).toBeGreaterThan(stale.requestedAt.getTime());
  });

  it("makes the lead when a contact is left after the conversation went to a person, or after it was resolved", async () => {
    const queued = newVisitor();
    const waiting = await write(queued, "My boiler is cold.");
    expect((await contact(queued, { phone: "(415) 555-0141" })).ok).toBe(true);
    expect(await owner.lead.findFirst({ where: { conversationId: waiting.conversationId } })).toMatchObject({ contactPhone: "+14155550141", need: "My boiler is cold." });

    const later = newVisitor();
    const resolved = await write(later, "Quote for gutters?");
    await run(RESOLVE, { id: resolved.conversationId });
    expect(await owner.lead.count({ where: { conversationId: resolved.conversationId } })).toBe(0);
    expect((await contact(later, { email: "gutters@example.com" })).ok).toBe(true);
    expect(await owner.lead.count({ where: { conversationId: resolved.conversationId } })).toBe(1);
  });

  it("puts a contact left after the last conversation closed on that conversation, and refuses an empty form", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "Roof check please");
    await run(RESOLVE, { id: conversationId });
    const later = new Date(Date.now() + (REOPEN_WINDOW_HOURS + 1) * 3_600_000);
    await fireDueTimers(later, { tenantId: company.id });
    expect((await owner.conversation.findUniqueOrThrow({ where: { id: conversationId } })).status).toBe("closed");

    expect(await contact(visitor, {}, later)).toMatchObject({ ok: false, errors: [{ code: "VALIDATION", reason: "required" }] });
    expect(await contact(visitor, { phone: "(415) 555-0142" }, later)).toEqual({ ok: true, value: { conversationId } });
    expect(await owner.conversation.count({ where: { visitorTokenHash: visitor } })).toBe(1);
    expect(await owner.lead.findFirst({ where: { conversationId } })).toMatchObject({ contactPhone: "+14155550142" });
  });

  it("gives the lead of a conversation the customer that the conversation is linked to", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "Fix my fence");
    await contact(visitor, { phone: "(415) 555-0143" });
    const customerId = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Fence Owner" } })).data!.customerSave.customer.id;
    expect((await run(LINK, { id: conversationId, customerId })).data!.conversationLinkCustomer.errors).toEqual([]);
    expect((await owner.lead.findFirstOrThrow({ where: { conversationId } })).customerId).toBe(customerId);
  });

  it("shows the assignee and lead of the previous conversation", async () => {
    const visitor = newVisitor();
    const { conversationId } = await write(visitor, "First visit");
    await contact(visitor, { phone: "(415) 555-0144" });
    const accepted = (await run(ACCEPT, { id: conversationId })).data!.conversationAccept.conversation;
    await run(RESOLVE, { id: conversationId });
    const lead = await owner.lead.findFirstOrThrow({ where: { conversationId } });
    const later = new Date(Date.now() + (REOPEN_WINDOW_HOURS + 1) * 3_600_000);
    await fireDueTimers(later, { tenantId: company.id });
    const next = await write(visitor, "Back again", newId(), later);
    const shown = (await run(`query($id: ID!) { conversation(id: $id) { previous { id assignee { id } lead { id } } } }`, { id: next.conversationId })).data!.conversation;
    expect(shown.previous).toEqual({ id: conversationId, assignee: { id: accepted.assignee.id }, lead: { id: lead.id } });
  });
});

describe("another company", () => {
  it("never sees the conversations of this one", async () => {
    const { conversationId } = await write(newVisitor(), "Private");
    const stranger = await createLogin(owner, "Stella Stranger");
    const other = await createStaffCompany(owner, stranger);
    const read = await staff(other.slug, stranger.cookie, ONE, { id: conversationId });
    expect(read.data!.conversation).toBeNull();
    expect((await staff(other.slug, stranger.cookie, MESSAGES, { id: conversationId })).data!.messages.totalCount).toBe(0);
    expect((await staff(other.slug, stranger.cookie, ACCEPT, { id: conversationId })).data!.conversationAccept.errors).toEqual([{ code: "NOT_FOUND", reason: null }]);
    const foreign = await visitorDoes(receiveVisitorMessage, { channelId: widgetId, visitorHash: newVisitor(), clientId: newId(), body: "Hi" }, new Date(), other.id);
    expect(foreign.ok).toBe(false);
  });
});

describe("retention", () => {
  it("deletes a conversation 3 years after its last message, and a closed one of a visitor without a customer after 1 year", async () => {
    const day = 24 * 3_600_000;
    const kept = await write(newVisitor(), "Keep me");
    const customerId = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Kept Customer" } })).data!.customerSave.customer.id;
    await run(LINK, { id: kept.conversationId, customerId });
    await run(SPAM, { id: kept.conversationId });

    const visitor = newVisitor();
    const closed = await write(visitor, "Spam of a visitor");
    await visitorDoes(saveVisitorContact, { channelId: widgetId, visitorHash: visitor, phone: "(415) 555-0177" });
    await run(RESOLVE, { id: closed.conversationId });
    const closedAt = Date.now() + (REOPEN_WINDOW_HOURS + 1) * 3_600_000;
    await fireDueTimers(new Date(closedAt), { tenantId: company.id });
    expect((await run(ONE, { id: closed.conversationId })).data!.conversation.status).toBe("CLOSED");
    const leadId = (await owner.lead.findFirstOrThrow({ where: { conversationId: closed.conversationId } })).id;

    await deleteOldConversations(new Date(closedAt + 364 * day), { tenantId: company.id });
    expect(await owner.conversation.count({ where: { id: closed.conversationId } })).toBe(1);
    await deleteOldConversations(new Date(closedAt + 366 * day), { tenantId: company.id });
    expect(await owner.conversation.count({ where: { id: closed.conversationId } })).toBe(0);
    expect(await owner.message.count({ where: { conversationId: closed.conversationId } })).toBe(0);
    expect(await owner.lead.findUniqueOrThrow({ where: { id: leadId } })).toMatchObject({ conversationId: null, contactPhone: "+14155550177" });
    expect(await owner.conversation.count({ where: { id: kept.conversationId } })).toBe(1);

    await deleteOldConversations(new Date(Date.now() + (3 * 365 + 1) * day), { tenantId: company.id });
    expect(await owner.conversation.count({ where: { id: kept.conversationId } })).toBe(0);
  });
});
