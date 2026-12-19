import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import { createFakeEmailSender } from "@/platform/email/fake";
import { RETRY_DELAYS_MS } from "@/platform/events/postgres";
import { newId } from "@/platform/ids";
import { ROLE_NAMES, roleKey, systemRoles, type RoleName } from "@/platform/permissions/roles";
import { withTenant } from "@/platform/tenancy";
import { CONVERSATION, CREATED_EVENT } from "@/platform/transitions";
import { addMember, contextOf, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { deleteOldNotifications, NOTIFICATION_KEPT_DAYS } from "./cleaning";
import { EMAIL_BATCH_MINUTES, notify, withdrawEmails, WITHDRAWN, type Notice } from "./notify";
import { titleOf } from "./queries";
import { NOT_TOLD, sendNotificationEmails } from "./send";
import { TOPIC_NAMES, TOPICS, WAITING_EMAIL_MINUTES, type Topic, type TopicName } from "./topics";

// PILOT-B10, part notifications: notices are made with notify, as the stories will make them, and read and set through
// the staff endpoint with a session, as the pages do. The emails go through the sender of the worker.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const NOTIFICATIONS = "query { notifications(first: 100) { nodes { id title subject { type id label } readAt } } }";
const NOTIFICATION_READ = "mutation($id: ID!) { notificationRead(id: $id) { notification { id readAt } errors { code } } }";
const PREFERENCES = "query { notificationPreferences { topic channels } }";
const PREFERENCE_SET =
  "mutation($topic: String!, $channels: [NotificationChannel!]!) { notificationPreferenceSet(topic: $topic, channels: $channels) { notificationPreference { topic channels } errors { code reason field } } }";
const LEAD_SAVE = "mutation($id: ID, $input: LeadInput!, $version: Int) { leadSave(id: $id, input: $input, version: $version) { lead { id version } errors { code } } }";
const SOURCES = "query { leadSources { id name } }";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Days between the email tests, more than the longest retry delay. */
const TEST_DAYS_APART = 2;

let company: { id: string; slug: string };
const logins = {} as Record<RoleName, TestLogin>;
const memberships = {} as Record<RoleName, string>;
let phoneSource: string;

const run = (login: TestLogin, query: string, variables: Record<string, unknown> = {}) => staff(company.slug, login.cookie, query, variables);
type Shown = { id: string; title: string; subject: { type: string; id: string; label: string } | null; readAt: string | null };
const shown = async (login: TestLogin) => (await run(login, NOTIFICATIONS)).data!.notifications.nodes as Shown[];
const titles = async (login: TestLogin) => (await shown(login)).map((node) => node.title);

const systemContext = (now = new Date()): RequestContext => ({ tenantId: company.id, actor: { type: "system", id: null }, requestId: newId(), now, can: () => true });
const tell = (notice: Notice, context: RequestContext = systemContext()) => withTenant(company.id, (tx) => notify(tx, context, notice));
const emailRows = (title: string) =>
  owner.notification.findMany({ where: { tenantId: company.id, channel: "email", payload: { path: ["title"], equals: title } }, orderBy: { createdAt: "asc" } });

/** A notice with a title of its own, so each test finds its own notices. */
function notice(topic: TopicName, mark: string, extra: Partial<Notice> = {}): Notice {
  return { topic, subject: null, cause: newId(), values: { name: mark, number: mark, title: mark }, to: Object.values(memberships), ...extra };
}

async function lead(ownerId: string) {
  const answer = await run(logins.Owner, LEAD_SAVE, { input: { sourceId: phoneSource, contactName: "Lou Range", ownerId } });
  expect(answer.data!.leadSave.errors).toEqual([]);
  return answer.data!.leadSave.lead as { id: string; version: number };
}

/** A conversation as a starting point, straight in the database with its created step, as the transitions test checks. */
async function conversation() {
  const id = newId();
  await owner.$transaction([
    owner.conversation.create({ data: { id, tenantId: company.id, audience: "customer", lastMessageAt: new Date() } }),
    owner.stateTransition.create({
      data: { id: newId(), tenantId: company.id, entityType: CONVERSATION.machine, entityId: id, event: CREATED_EVENT, toState: CONVERSATION.initial, actorType: "system", eventId: newId(), occurredAt: new Date() },
    }),
  ]);
  return id;
}

/** Whether a system role is told of a topic, from the topic table and the roles of docs/api/permissions.md. */
function toldByTable(role: RoleName, topic: TopicName): boolean {
  const entry: Topic = TOPICS[topic];
  if (entry.permission === null) return role === "Owner";
  const grant = systemRoles()[role].find((row) => row.permission === entry.permission);
  return grant !== undefined && (!entry.wholeRange || grant.scope === "ALL");
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  logins.Owner = await createLogin(owner, "Nora Notice");
  company = await createStaffCompany(owner, logins.Owner);
  memberships.Owner = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, userId: logins.Owner.userId } })).id;
  for (const role of ROLE_NAMES.filter((name) => name !== "Owner")) {
    logins[role] = await createLogin(owner, `${role} Notice`);
    memberships[role] = (await addMember(owner, company.id, logins[role], roleKey(role))).membershipId;
  }
  phoneSource = ((await run(logins.Owner, SOURCES)).data!.leadSources as { id: string; name: string }[]).find((source) => source.name === "Phone")!.id;
});

describe("who is told", () => {
  it("has the topics of the table of PILOT-B10, each with the permission the table names", () => {
    const story = readFileSync("docs/milestones/pilot/backend.md", "utf8");
    const rows = [...story.matchAll(/^\| `([a-z_]+)` \| [^|]+ \| ([^|]+) \| [^|]+ \|$/gm)].map(([, topic, goesTo]) => ({ topic, goesTo }));
    expect(rows.map((row) => row.topic)).toEqual(TOPIC_NAMES);
    for (const { topic, goesTo } of rows) {
      const entry: Topic = TOPICS[topic as TopicName];
      const named = [...goesTo.matchAll(/`([a-z]+\.[a-z]+)`/g)].map((match) => match[1]);
      if (entry.audience === "permission" && named.length > 0) expect(named).toEqual([entry.permission, ...Object.values(entry.permissionOf ?? {})]);
      if (entry.audience === "owner") expect(goesTo.trim()).toBe("Owner");
    }
  });

  // Done when 1.
  it("tells each system role of each topic as the topic table and the permissions say", async () => {
    const mark = (topic: TopicName) => `table-${topic}`;
    for (const topic of TOPIC_NAMES) await tell(notice(topic, mark(topic)));
    for (const role of ROLE_NAMES) {
      const got = await titles(logins[role]);
      const expected = TOPIC_NAMES.filter((topic) => toldByTable(role, topic)).map((topic) => titleOf(topic, { name: mark(topic), number: mark(topic), title: mark(topic) }));
      const ownTopics = TOPIC_NAMES.map((topic) => titleOf(topic, { name: mark(topic), number: mark(topic), title: mark(topic) }));
      expect({ role, titles: got.filter((title) => ownTopics.includes(title)).sort() }).toEqual({ role, titles: expected.sort() });
    }
  });

  it("does not tell the person who caused it", async () => {
    await tell(notice("online_booking", "self-booking"), await contextOf(company.id, logins.Operations));
    const title = titleOf("online_booking", { name: "self-booking" });
    expect(await titles(logins.Operations)).not.toContain(title);
    expect(await titles(logins.Admin)).toContain(title);
  });

  it("tells a specialist with the OWN range only of their own lead, and hides it again when the lead leaves them", async () => {
    const others = await lead(memberships.Owner);
    const own = await lead(memberships.Specialist);
    const subject = (id: string) => ({ type: "lead", id, label: "Lou Range" });
    await tell(notice("task_assigned", "range-other", { subject: subject(others.id), to: [memberships.Specialist] }));
    await tell(notice("task_assigned", "range-own", { subject: subject(own.id), to: [memberships.Specialist] }));
    const list = await shown(logins.Specialist);
    expect(list.map((node) => node.title)).not.toContain(titleOf("task_assigned", { title: "range-other" }));
    expect(list.find((node) => node.title === titleOf("task_assigned", { title: "range-own" }))?.subject).toEqual({ type: "LEAD", id: own.id, label: "Lou Range" });

    // Checked again on reading: the lead goes to the owner, and the notice leaves the list and cannot be marked read.
    const id = list.find((node) => node.title === titleOf("task_assigned", { title: "range-own" }))!.id;
    const moved = await run(logins.Owner, LEAD_SAVE, { id: own.id, version: own.version, input: { sourceId: phoneSource, contactName: "Lou Range", ownerId: memberships.Owner } });
    expect(moved.data!.leadSave.errors).toEqual([]);
    expect(await titles(logins.Specialist)).not.toContain(titleOf("task_assigned", { title: "range-own" }));
    expect((await run(logins.Specialist, NOTIFICATION_READ, { id })).data!.notificationRead).toEqual({ notification: null, errors: [{ code: "NOT_FOUND" }] });
  });

  it("marks a notice read, and reading it again changes nothing", async () => {
    await tell(notice("online_booking", "read-me"));
    const node = (await shown(logins.Admin)).find((entry) => entry.title === titleOf("online_booking", { name: "read-me" }))!;
    expect(node.readAt).toBeNull();
    const first = (await run(logins.Admin, NOTIFICATION_READ, { id: node.id })).data!.notificationRead;
    expect(first.errors).toEqual([]);
    expect(first.notification.readAt).not.toBeNull();
    expect((await run(logins.Admin, NOTIFICATION_READ, { id: node.id })).data!.notificationRead.notification.readAt).toBe(first.notification.readAt);
    // Another member does not find it.
    expect((await run(logins.Operations, NOTIFICATION_READ, { id: node.id })).data!.notificationRead.errors).toEqual([{ code: "NOT_FOUND" }]);
  });
});

describe("preferences", () => {
  it("lists only the topics the member may be told of, with email on where the table says so", async () => {
    for (const role of ROLE_NAMES) {
      const permissions = new Set(systemRoles()[role].map((row) => row.permission));
      const listed = TOPIC_NAMES.filter((topic) => {
        const entry: Topic = TOPICS[topic];
        return toldByTable(role, topic) || Object.values(entry.permissionOf ?? {}).some((permission) => permissions.has(permission));
      });
      const answer = (await run(logins[role], PREFERENCES)).data!.notificationPreferences as { topic: string; channels: string[] }[];
      expect({ role, topics: answer.map((entry) => entry.topic) }).toEqual({ role, topics: listed });
      for (const entry of answer) expect(entry.channels).toEqual(TOPICS[entry.topic as TopicName].email ? ["IN_APP", "EMAIL"] : ["IN_APP"]);
    }
  });

  it("answers SMS, push and a topic that is not listed with VALIDATION", async () => {
    const sms = (await run(logins.Admin, PREFERENCE_SET, { topic: "online_booking", channels: ["IN_APP", "SMS"] })).data!.notificationPreferenceSet;
    expect(sms).toEqual({ notificationPreference: null, errors: [{ code: "VALIDATION", reason: "channel_not_offered", field: ["channels"] }] });
    const push = (await run(logins.Admin, PREFERENCE_SET, { topic: "online_booking", channels: ["PUSH"] })).data!.notificationPreferenceSet;
    expect(push.errors[0].code).toBe("VALIDATION");
    const unlisted = (await run(logins.HR, PREFERENCE_SET, { topic: "payment_problem", channels: ["IN_APP"] })).data!.notificationPreferenceSet;
    expect(unlisted.errors).toEqual([{ code: "VALIDATION", reason: "topic_unknown", field: ["topic"] }]);
  });

  it("stops the notices of a topic on the page when the member switches the page off", async () => {
    const set = (await run(logins.Finance, PREFERENCE_SET, { topic: "payment_problem", channels: ["EMAIL"] })).data!.notificationPreferenceSet;
    expect(set).toEqual({ notificationPreference: { topic: "payment_problem", channels: ["EMAIL"] }, errors: [] });
    await tell(notice("payment_problem", "page-off"));
    expect(await titles(logins.Finance)).not.toContain(titleOf("payment_problem", { number: "page-off" }));
    expect(await titles(logins.Admin)).toContain(titleOf("payment_problem", { number: "page-off" }));
    await run(logins.Finance, PREFERENCE_SET, { topic: "payment_problem", channels: ["IN_APP", "EMAIL"] });
  });
});

describe("emails", () => {
  let sender: ReturnType<typeof createFakeEmailSender>;
  // Each test runs on its own day, so the emails of one topic of earlier tests do not batch with its own.
  let days = 0;
  let now: number;
  const sentTo = (login: TestLogin, subject: string) => sender.sent.filter((email) => email.to === login.email && email.subject === subject);
  const send = (after = 0) => sendNotificationEmails(new Date(now + after), sender, { tenantId: company.id });
  const tellAt = (event: Notice, after = 0) => tell(event, systemContext(new Date(now + after)));

  beforeEach(async () => {
    days += TEST_DAYS_APART;
    now = Date.now() + days * DAY_MS;
    // Emails left by the tests above go out first, so each test counts only its own.
    await sendNotificationEmails(new Date(now), createFakeEmailSender(), { tenantId: company.id });
    sender = createFakeEmailSender();
  });

  it("sends the title with a link to the company, once", async () => {
    await tellAt(notice("approval_needed", "mail-once"));
    expect(await send()).toBeGreaterThan(0);
    const subject = titleOf("approval_needed", { number: "mail-once" });
    const [email] = sentTo(logins.Operations, subject);
    expect(email.text).toContain(`http://localhost:3000/t/${company.slug}`);
    expect(email.text).toContain(logins.Operations.fullName);
    expect(sentTo(logins.Finance, subject)).toEqual([]);
    await send();
    expect(sentTo(logins.Operations, subject)).toHaveLength(1);
  });

  // Done when 3, for notices and emails.
  it("gives one notice and one email for the same event handled twice", async () => {
    const event = notice("approval_needed", "twice");
    await tellAt(event);
    await tellAt(event);
    const subject = titleOf("approval_needed", { number: "twice" });
    expect((await titles(logins.Admin)).filter((title) => title === subject)).toHaveLength(1);
    await send();
    expect(sentTo(logins.Admin, subject)).toHaveLength(1);
  });

  it(`gives one email for several events of one record and topic within ${EMAIL_BATCH_MINUTES} minutes`, async () => {
    const subject = { type: "lead", id: (await lead(memberships.Owner)).id, label: "Lou Range" };
    const title = titleOf("task_assigned", { title: "batch" });
    await tellAt(notice("task_assigned", "batch", { subject, to: [memberships.Admin] }));
    await tellAt(notice("task_assigned", "batch", { subject, to: [memberships.Admin] }), MINUTE_MS);
    expect((await titles(logins.Admin)).filter((shownTitle) => shownTitle === title)).toHaveLength(2);
    await send(2 * MINUTE_MS);
    expect(sentTo(logins.Admin, title)).toHaveLength(1);
    await tellAt(notice("task_assigned", "batch", { subject, to: [memberships.Admin] }), (EMAIL_BATCH_MINUTES + 2) * MINUTE_MS);
    await send((EMAIL_BATCH_MINUTES + 2) * MINUTE_MS);
    expect(sentTo(logins.Admin, title)).toHaveLength(2);
  });

  it(`sends conversation_waiting after ${WAITING_EMAIL_MINUTES} minutes, unless its story withdrew it`, async () => {
    const waiting = { type: "conversation", id: await conversation(), label: "Chat" };
    const withdrawn = { type: "conversation", id: await conversation(), label: "Chat" };
    await tellAt(notice("conversation_waiting", "waits", { subject: waiting }));
    await tellAt(notice("conversation_waiting", "taken", { subject: withdrawn }));
    await send(MINUTE_MS);
    expect(sender.sent).toEqual([]);
    expect(await withTenant(company.id, (tx) => withdrawEmails(tx, new Date(now + MINUTE_MS), "conversation_waiting", withdrawn.id))).toBeGreaterThan(0);
    await send(WAITING_EMAIL_MINUTES * MINUTE_MS);
    expect(sentTo(logins.Operations, titleOf("conversation_waiting", { name: "waits" }))).toHaveLength(1);
    expect(sentTo(logins.Operations, titleOf("conversation_waiting", { name: "taken" }))).toEqual([]);
    expect((await emailRows("taken")).every((row) => row.error === WITHDRAWN)).toBe(true);
  });

  it("sends no email of a topic the member switched email off for, before or after the notice", async () => {
    await run(logins.Finance, PREFERENCE_SET, { topic: "payment_problem", channels: ["IN_APP"] });
    await tellAt(notice("payment_problem", "email-off"));
    await run(logins.Admin, PREFERENCE_SET, { topic: "payment_problem", channels: ["IN_APP"] });
    await send();
    const title = titleOf("payment_problem", { number: "email-off" });
    expect(sentTo(logins.Finance, title)).toEqual([]);
    expect(sentTo(logins.Admin, title)).toEqual([]);
    expect(sentTo(logins.Owner, title)).toHaveLength(1);
    const rows = await emailRows("email-off");
    expect(rows.map((row) => row.recipientId)).not.toContain(memberships.Finance);
    expect(rows.find((row) => row.recipientId === memberships.Admin)?.error).toBe(NOT_TOLD);
    for (const login of [logins.Finance, logins.Admin]) await run(login, PREFERENCE_SET, { topic: "payment_problem", channels: ["IN_APP", "EMAIL"] });
  });

  it("checks the range again before sending", async () => {
    const own = await lead(memberships.Specialist);
    await tellAt(notice("task_assigned", "range-mail", { subject: { type: "lead", id: own.id, label: "Lou Range" }, to: [memberships.Specialist] }));
    expect(await emailRows("range-mail")).toHaveLength(1);
    await run(logins.Owner, LEAD_SAVE, { id: own.id, version: own.version, input: { sourceId: phoneSource, contactName: "Lou Range", ownerId: memberships.Owner } });
    await send();
    expect(sentTo(logins.Specialist, titleOf("task_assigned", { title: "range-mail" }))).toEqual([]);
    expect((await emailRows("range-mail"))[0].error).toBe(NOT_TOLD);
  });

  it("tries a failed email again after the retry delays, then gives up with the error", async () => {
    await tellAt(notice("chat_spike", "retry"));
    sender.failNext(1);
    await send();
    expect((await emailRows("retry"))[0]).toMatchObject({ attempts: 1, sentAt: null, failedAt: null, sendAfter: new Date(now + RETRY_DELAYS_MS[0]) });
    await send(RETRY_DELAYS_MS[0]);
    expect(sentTo(logins.Owner, titleOf("chat_spike", {}))).toHaveLength(1);

    // A day later, past the batch of chat_spike.
    await tellAt(notice("chat_spike", "give-up"), DAY_MS);
    sender.failNext(RETRY_DELAYS_MS.length + 1);
    let after = DAY_MS;
    for (const delay of [0, ...RETRY_DELAYS_MS]) {
      after += delay;
      await send(after);
    }
    const [row] = await emailRows("give-up");
    expect(row).toMatchObject({ attempts: RETRY_DELAYS_MS.length + 1, sentAt: null, error: "The email was not sent." });
    expect(row.failedAt).not.toBeNull();
  });
});

describe("cleaning", () => {
  it("deletes notices after 90 days, as Decided in PILOT-B10", async () => {
    expect(NOTIFICATION_KEPT_DAYS).toBe(90);
    await tell(notice("online_booking", "old"), systemContext(new Date(Date.now() - 91 * DAY_MS)));
    await tell(notice("online_booking", "kept"), systemContext(new Date(Date.now() - 89 * DAY_MS)));
    expect(await deleteOldNotifications(new Date(), { tenantId: company.id })).toBeGreaterThan(0);
    expect(await titles(logins.Admin)).not.toContain(titleOf("online_booking", { name: "old" }));
    expect(await titles(logins.Admin)).toContain(titleOf("online_booking", { name: "kept" }));
  });
});
