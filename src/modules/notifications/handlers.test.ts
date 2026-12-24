import { parse, subscribe } from "graphql";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { CHAT_SPIKE_EVENT } from "@/modules/conversations/widget";
import { QUEUED } from "@/modules/conversations/workflow";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import type { GraphQLContext } from "@/platform/graphql/context";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { liveUpdates } from "@/platform/live";
import { ROLE_NAMES, roleKey, systemRoles, type RoleName } from "@/platform/permissions/roles";
import { withTenant } from "@/platform/tenancy";
import { CONVERSATION, CREATED_EVENT, KNOWLEDGE_DOCUMENT_VERSION } from "@/platform/transitions";
import { t } from "@/ui/messages";
import { addMember, contextOf, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { announceNotifications, KNOWLEDGE_FAILED_EVENTS, registerNotificationHandlers, LEAD_CREATED, tellChatSpike, tellConversationWaiting, tellKnowledgeFailed, tellLeadNew } from "./handlers";
import { NOTIFICATION_CREATED, notify, WITHDRAWN } from "./notify";
import { titleOf } from "./queries";
import { TOPICS, type Topic, type TopicName } from "./topics";

// PILOT-B10, part chat topics and notificationReceived: the handlers of the worker get the events of the chat, as the
// worker gives them, and tell the members by the table of topics. A new notice reaches the open page of its member
// through notificationReceived, after its event is delivered, as in the test of scheduleChanged.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const NOTIFICATIONS = "query { notifications(first: 100) { nodes { id title subject { type id label } } } }";
const LEAD_SAVE = "mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } errors { code } } }";
const SOURCES = "query { leadSources { id name } }";
/** How long a message may take through events and LiveUpdates in a test. */
const ARRIVAL_MS = 5_000;

let company: { id: string; slug: string };
const logins = {} as Record<RoleName, TestLogin>;
const memberships = {} as Record<RoleName, string>;
let phoneSource: string;

type Shown = { id: string; title: string; subject: { type: string; id: string; label: string } | null };
const shown = async (login: TestLogin) => (await staff(company.slug, login.cookie, NOTIFICATIONS)).data!.notifications.nodes as Shown[];
const count = async (login: TestLogin, title: string) => (await shown(login)).filter((node) => node.title === title).length;

/** Whether a system role is told of a topic, from the topic table and the roles of docs/api/permissions.md. */
function toldByTable(role: RoleName, topic: TopicName): boolean {
  const entry: Topic = TOPICS[topic];
  if (entry.permission === null) return role === "Owner";
  const grant = systemRoles()[role].find((row) => row.permission === entry.permission);
  return grant !== undefined && (!entry.wholeRange || grant.scope === "ALL");
}

/** An event as the worker gives it to a handler. */
const event = (type: string, entity: { type: string; id: string }, data: Record<string, unknown> = {}): DomainEvent => ({
  id: newId(),
  type,
  tenantId: company.id,
  occurredAt: new Date(),
  entity,
  data,
});

/** A conversation in a status, straight in the database with its created step, as the transitions test checks. */
async function conversation(status: string, visitorName: string | null) {
  const id = newId();
  await owner.$transaction([
    owner.conversation.create({ data: { id, tenantId: company.id, audience: "customer", status, visitorName, lastMessageAt: new Date() } }),
    owner.stateTransition.create({
      data: { id: newId(), tenantId: company.id, entityType: CONVERSATION.machine, entityId: id, event: CREATED_EVENT, toState: status, actorType: "system", eventId: newId(), occurredAt: new Date() },
    }),
  ]);
  return id;
}

const waitingEvent = (id: string, from: string, to: string) => event(`${CONVERSATION.machine}.routed`, { type: CONVERSATION.machine, id }, { from, to, eventId: newId() });

afterAll(async () => {
  await owner.$disconnect();
  await liveUpdates().close();
});

beforeAll(async () => {
  logins.Owner = await createLogin(owner, "Hana Handler");
  company = await createStaffCompany(owner, logins.Owner);
  memberships.Owner = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, userId: logins.Owner.userId } })).id;
  for (const role of ROLE_NAMES.filter((name) => name !== "Owner")) {
    logins[role] = await createLogin(owner, `${role} Handler`);
    memberships[role] = (await addMember(owner, company.id, logins[role], roleKey(role))).membershipId;
  }
  phoneSource = ((await staff(company.slug, logins.Owner.cookie, SOURCES)).data!.leadSources as { id: string; name: string }[]).find((source) => source.name === "Phone")!.id;
});

describe("conversation_waiting", () => {
  it("tells everyone with conversation.reply when a conversation starts to wait, once for the same event", async () => {
    const id = await conversation(QUEUED, "Wanda Wait");
    const routed = waitingEvent(id, CONVERSATION.initial, QUEUED);
    await tellConversationWaiting(routed);
    await tellConversationWaiting(routed);
    const title = titleOf("conversation_waiting", { name: "Wanda Wait" });
    for (const role of ROLE_NAMES) expect({ role, told: await count(logins[role], title) }).toEqual({ role, told: toldByTable(role, "conversation_waiting") ? 1 : 0 });
    const node = (await shown(logins.Owner)).find((entry) => entry.title === title)!;
    expect(node.subject).toEqual({ type: "CONVERSATION", id, label: "Wanda Wait" });
  });

  it("names a visitor without a name as a visitor", async () => {
    const id = await conversation(QUEUED, null);
    await tellConversationWaiting(waitingEvent(id, CONVERSATION.initial, QUEUED));
    expect(await count(logins.Owner, titleOf("conversation_waiting", { name: t("notifications.visitor") }))).toBe(1);
  });

  it("tells no one when the conversation no longer waits as the event is handled", async () => {
    const id = await conversation("human_active", "Tom Taken");
    await tellConversationWaiting(waitingEvent(id, CONVERSATION.initial, QUEUED));
    expect(await count(logins.Owner, titleOf("conversation_waiting", { name: "Tom Taken" }))).toBe(0);
  });

  it("tells no one of a step that keeps a conversation waiting", async () => {
    const id = await conversation(QUEUED, "Kim Kept");
    await tellConversationWaiting(waitingEvent(id, QUEUED, QUEUED));
    expect(await count(logins.Owner, titleOf("conversation_waiting", { name: "Kim Kept" }))).toBe(0);
  });

  it("withdraws the email that is not due yet when the conversation stops waiting", async () => {
    const id = await conversation(QUEUED, "Eli Email");
    await tellConversationWaiting(waitingEvent(id, CONVERSATION.initial, QUEUED));
    const emails = () => owner.notification.findMany({ where: { tenantId: company.id, channel: "email", subjectId: id } });
    expect((await emails()).length).toBeGreaterThan(0);
    expect((await emails()).every((row) => row.sentAt === null && row.error === null)).toBe(true);
    await owner.conversation.update({ where: { id }, data: { status: "human_active" } });
    await tellConversationWaiting(waitingEvent(id, QUEUED, "human_active"));
    expect((await emails()).every((row) => row.error === WITHDRAWN)).toBe(true);
  });
});

describe("lead_new", () => {
  async function lead(name: string) {
    const answer = await staff(company.slug, logins.Owner.cookie, LEAD_SAVE, { input: { sourceId: phoneSource, contactName: name } });
    expect(answer.data!.leadSave.errors).toEqual([]);
    return answer.data!.leadSave.lead.id as string;
  }

  it("tells everyone with lead.manage and the range all of a lead of the chat, once for the same event", async () => {
    const id = await lead("Cara Chat");
    await owner.lead.update({ where: { id }, data: { conversationId: await conversation(QUEUED, "Cara Chat") } });
    const createdEvent = event(LEAD_CREATED, { type: "lead", id });
    await tellLeadNew(createdEvent);
    await tellLeadNew(createdEvent);
    const title = titleOf("lead_new", { name: "Cara Chat" });
    for (const role of ROLE_NAMES) expect({ role, told: await count(logins[role], title) }).toEqual({ role, told: toldByTable(role, "lead_new") ? 1 : 0 });
  });

  it("tells no one of a lead that a member made", async () => {
    const id = await lead("Mia Manual");
    await tellLeadNew(event(LEAD_CREATED, { type: "lead", id }));
    for (const role of ROLE_NAMES) expect(await count(logins[role], titleOf("lead_new", { name: "Mia Manual" }))).toBe(0);
  });
});

describe("chat_spike", () => {
  it("tells the owners only, once for the same event", async () => {
    const spike = event(CHAT_SPIKE_EVENT, { type: "channel_account", id: newId() });
    await tellChatSpike(spike);
    await tellChatSpike(spike);
    const title = titleOf("chat_spike", {});
    for (const role of ROLE_NAMES) expect({ role, told: await count(logins[role], title) }).toEqual({ role, told: role === "Owner" ? 1 : 0 });
  });
});

describe("knowledge_failed", () => {
  /** A document with one version uploaded by a member, in a status, straight in the database. */
  async function version(title: string, uploader: string, status: string) {
    const fileId = newId();
    const documentId = newId();
    const id = newId();
    await owner.$transaction([
      owner.fileObject.create({
        data: { id: fileId, tenantId: company.id, storageKey: `${company.id}/knowledge/${fileId}`, name: `${title}.pdf`, mimeType: "application/pdf", sizeBytes: BigInt(1), uploadedByType: "member", uploadedById: uploader },
      }),
      owner.knowledgeDocument.create({ data: { id: documentId, tenantId: company.id, title, audience: "customer" } }),
      owner.knowledgeDocumentVersion.create({ data: { id, tenantId: company.id, documentId, versionNo: 1, fileId, status, checksum: "", error: "damaged", uploadedBy: uploader } }),
      // Its created history row, in the same transaction, as the upload command writes it (#622).
      owner.stateTransition.create({
        data: { id: newId(), tenantId: company.id, entityType: KNOWLEDGE_DOCUMENT_VERSION.machine, entityId: id, event: CREATED_EVENT, toState: status, actorType: "system", eventId: newId(), occurredAt: new Date() },
      }),
    ]);
    return { id, documentId };
  }
  const failed = (id: string, name = "indexing_failed") =>
    event(`${KNOWLEDGE_DOCUMENT_VERSION.machine}.${name}`, { type: KNOWLEDGE_DOCUMENT_VERSION.machine, id }, { from: "processing", to: "failed", eventId: newId(), error: "damaged" });

  it("is handled for both events after which a version fails", () => {
    expect(KNOWLEDGE_FAILED_EVENTS).toEqual([`${KNOWLEDGE_DOCUMENT_VERSION.machine}.scan_failed`, `${KNOWLEDGE_DOCUMENT_VERSION.machine}.indexing_failed`]);
    const handled = new Map<string, unknown[]>();
    registerNotificationHandlers({ on: (type: string, handler: unknown) => handled.set(type, [...(handled.get(type) ?? []), handler]) } as unknown as EventBus);
    for (const type of KNOWLEDGE_FAILED_EVENTS) expect(handled.get(type)).toEqual([tellKnowledgeFailed]);
  });

  it("tells only the person who uploaded the version, once for the same event, by the document name", async () => {
    const { id, documentId } = await version("Price list", memberships.Admin, "failed");
    const failure = failed(id);
    await tellKnowledgeFailed(failure);
    await tellKnowledgeFailed(failure);
    const title = titleOf("knowledge_failed", { name: "Price list" });
    for (const role of ROLE_NAMES) expect({ role, told: await count(logins[role], title) }).toEqual({ role, told: role === "Admin" ? 1 : 0 });
    // The page has no Subject for a knowledge document; it opens it from the knowledge list.
    const answer = await staff(company.slug, logins.Admin.cookie, NOTIFICATIONS);
    expect(answer.errors).toBeUndefined();
    expect((answer.data!.notifications.nodes as Shown[]).find((entry) => entry.title === title)!.subject).toBeNull();
    const rows = await owner.notification.findMany({ where: { tenantId: company.id, topic: "knowledge_failed", subjectId: documentId } });
    expect(rows.map((row) => [row.recipientId, row.channel])).toEqual([[memberships.Admin, "in_app"]]);
  });

  it("tells again when the version fails again after it was read again", async () => {
    const { id } = await version("Warranty", memberships.Admin, "failed");
    await tellKnowledgeFailed(failed(id, "scan_failed"));
    await tellKnowledgeFailed(failed(id));
    expect(await count(logins.Admin, titleOf("knowledge_failed", { name: "Warranty" }))).toBe(2);
  });

  it("tells no one when the version is no longer failed as the event is handled", async () => {
    const { id } = await version("Retried", memberships.Admin, "processing");
    await tellKnowledgeFailed(failed(id));
    expect(await count(logins.Admin, titleOf("knowledge_failed", { name: "Retried" }))).toBe(0);
  });

  it("tells no one when the uploader can no longer read knowledge", async () => {
    const reads = (role: RoleName) => systemRoles()[role].some((row) => row.permission === TOPICS.knowledge_failed.permission);
    const role = ROLE_NAMES.find((name) => !reads(name))!;
    const { id } = await version("Lost access", memberships[role], "failed");
    await tellKnowledgeFailed(failed(id));
    expect(await count(logins[role], titleOf("knowledge_failed", { name: "Lost access" }))).toBe(0);
  });
});

describe("notificationReceived", () => {
  const systemContext = (): RequestContext => ({ tenantId: company.id, actor: { type: "system", id: null }, requestId: newId(), now: new Date(), can: () => true });
  const tell = (topic: TopicName, mark: string, to: string[]) =>
    withTenant(company.id, (tx) => notify(tx, systemContext(), { topic, subject: null, cause: newId(), values: { name: mark, title: mark, number: mark }, to }));
  const handled = new Set<string>();
  const events = async () => (await owner.outboxEvent.findMany({ where: { tenantId: company.id, eventType: NOTIFICATION_CREATED }, orderBy: { createdAt: "asc" } })).filter((row) => !handled.has(row.id));

  async function listen(login: TestLogin) {
    const contextValue: GraphQLContext = { requestId: newId(), request: new Request("http://test/"), session: await contextOf(company.id, login), companyId: company.id, idempotencyKey: null };
    const stream = (await subscribe({ schema: staffSchema, document: parse("subscription { notificationReceived { id title } }"), contextValue })) as AsyncGenerator<{
      data?: { notificationReceived: { id: string; title: string } };
    }>;
    // Listening starts with the first read; give the LISTEN connection a moment.
    const first = stream.next();
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { stream, first };
  }

  /** Gives the new events of notices of this company to the handler, until the message arrived or the time is up. */
  async function deliverUntil<T>(arrival: Promise<T>): Promise<T | "late"> {
    const late = new Promise<"late">((resolve) => setTimeout(() => resolve("late"), ARRIVAL_MS));
    let done = false;
    const result = Promise.race([arrival, late]).finally(() => (done = true));
    while (!done) {
      for (const row of await events()) {
        handled.add(row.id);
        const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
        await announceNotifications({ id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data });
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return result;
  }

  it("announces only the notices made now: the same cause again publishes no event", async () => {
    await deliverUntil(Promise.resolve());
    const cause = newId();
    const again = () => withTenant(company.id, (tx) => notify(tx, systemContext(), { topic: "task_assigned", subject: null, cause, values: { title: "announce-once" }, to: [memberships.Admin] }));
    await again();
    await again();
    const rows = await events();
    expect(rows).toHaveLength(1);
    const notices = (rows[0].payload as { data: { notices: { id: string; membershipId: string }[] } }).data.notices;
    const own = (await shown(logins.Admin)).find((node) => node.title === titleOf("task_assigned", { title: "announce-once" }))!;
    expect(notices).toEqual([{ id: own.id, membershipId: memberships.Admin }]);
    handled.add(rows[0].id);
  });

  it("pushes a new notice to the open page of its member, after its event is delivered", async () => {
    const { stream, first } = await listen(logins.Admin);
    await tell("task_assigned", "live-own", [memberships.Admin]);
    const message = await deliverUntil(first);
    expect(message).not.toBe("late");
    const own = (await shown(logins.Admin)).find((node) => node.title === titleOf("task_assigned", { title: "live-own" }))!;
    expect((message as { value?: { data?: unknown } }).value?.data).toEqual({ notificationReceived: { id: own.id, title: own.title } });
    await stream.return(undefined);
  });

  it("gives a member only their own notices", async () => {
    const { stream, first } = await listen(logins.Specialist);
    await tell("task_assigned", "live-other", [memberships.Admin]);
    await tell("task_assigned", "live-mine", [memberships.Specialist]);
    const message = await deliverUntil(first);
    expect((message as { value?: { data?: { notificationReceived: { title: string } } } }).value?.data?.notificationReceived.title).toBe(titleOf("task_assigned", { title: "live-mine" }));
    await stream.return(undefined);
  });
});
