import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { createDatabase } from "@/platform/db";
import { createFakeEmailSender } from "@/platform/email/fake";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { titleOf } from "@/modules/notifications/queries";
import { sendNotificationEmails } from "@/modules/notifications/send";
import { makeSystemTask, TASK_TITLE_MAX } from "./commands";

// PILOT-B10, part tasks: through the staff endpoint with a session, as the task list and the record pages ask.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const TASK = "id version title dueAt doneAt subject { type id label } assignee { id name } createdBy { type id name }";
const TASKS = `query($assigneeId: ID, $subject: SubjectInput, $done: Boolean) { tasks(assigneeId: $assigneeId, subject: $subject, done: $done) { nodes { ${TASK} } } }`;
const TASK_SAVE = `mutation($id: ID, $input: TaskInput!, $version: Int) { taskSave(id: $id, input: $input, version: $version) { task { ${TASK} } errors { code reason field } } }`;
const TASK_COMPLETE = `mutation($id: ID!, $version: Int) { taskComplete(id: $id, version: $version) { task { ${TASK} } errors { code reason field } } }`;
const NOTIFICATIONS = "query { notifications(first: 100) { nodes { title subject { type } } } }";
const LEAD_SAVE = "mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } errors { code } } }";
const SOURCES = "query { leadSources { id name } }";
const MEMBER_REMOVE = "mutation($id: ID!, $reassignToId: ID) { memberRemove(id: $id, reassignToId: $reassignToId) { errors { code } } }";

type Task = { id: string; version: number; title: string; dueAt: string | null; doneAt: string | null; subject: { type: string; id: string; label: string } | null; assignee: { id: string; name: string } | null; createdBy: { type: string; id: string | null; name: string } };

let company: { id: string; slug: string };
let founder: TestLogin;
let founderId: string;
const logins: Record<string, TestLogin> = {};
const members: Record<string, string> = {};
let phoneSource: string;

const run = (login: TestLogin, query: string, variables: Record<string, unknown> = {}) => staff(company.slug, login.cookie, query, variables);
const list = async (login: TestLogin, variables: Record<string, unknown> = {}) => (await run(login, TASKS, variables)).data!.tasks.nodes as Task[];
const ids = async (login: TestLogin, variables: Record<string, unknown> = {}) => (await list(login, variables)).map((task) => task.id);

async function save(login: TestLogin, input: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return (await run(login, TASK_SAVE, { input, ...extra })).data!.taskSave as { task: Task | null; errors: { code: string; reason?: string; field?: string[] }[] };
}

async function made(login: TestLogin, input: Record<string, unknown>): Promise<Task> {
  const answer = await save(login, input);
  expect(answer.errors).toEqual([]);
  return answer.task!;
}

async function lead(ownerId: string, contactName: string) {
  const answer = await run(founder, LEAD_SAVE, { input: { sourceId: phoneSource, contactName, ownerId } });
  expect(answer.data!.leadSave.errors).toEqual([]);
  return answer.data!.leadSave.lead.id as string;
}

const notified = async (login: TestLogin, title: string) =>
  ((await run(login, NOTIFICATIONS)).data!.notifications.nodes as { title: string }[]).filter((node) => node.title === titleOf("task_assigned", { title })).length;

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Tara Tasks");
  company = await createStaffCompany(owner, founder);
  founderId = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, userId: founder.userId } })).id;
  for (const [name, role] of [["admin", "admin"], ["hr", "hr"], ["sam", "specialist"], ["sid", "specialist"], ["leaver", "operations"]]) {
    logins[name] = await createLogin(owner, `${name} Tasks`);
    members[name] = (await addMember(owner, company.id, logins[name], role)).membershipId;
  }
  phoneSource = ((await run(founder, SOURCES)).data!.leadSources as { id: string; name: string }[]).find((source) => source.name === "Phone")!.id;
});

describe("taskSave", () => {
  it("makes a task with a title, a person, a due time and a record, made by the member", async () => {
    const leadId = await lead(founderId, "Dora Due");
    const dueAt = "2027-01-15T16:00:00.000Z";
    const task = await made(founder, { title: "  Call back Dora  ", assigneeId: members.admin, dueAt, subject: { type: "LEAD", id: leadId } });
    expect(task).toMatchObject({ title: "Call back Dora", dueAt, doneAt: null, subject: { type: "LEAD", id: leadId, label: "Dora Due" }, assignee: { id: members.admin } });
    expect(task.createdBy).toEqual({ type: "MEMBER", id: founderId, name: "Tara Tasks" });
    expect(await ids(logins.admin, { assigneeId: members.admin })).toContain(task.id);
    expect(await ids(founder, { subject: { type: "LEAD", id: leadId } })).toEqual([task.id]);
  });

  it("tells the person a task was given to them, and not the one who gave it to themselves", async () => {
    await made(founder, { title: "Given to Admin", assigneeId: members.admin });
    await made(logins.admin, { title: "Taken by Admin", assigneeId: members.admin });
    expect(await notified(logins.admin, "Given to Admin")).toBe(1);
    expect(await notified(logins.admin, "Taken by Admin")).toBe(0);
    const nodes = (await run(logins.admin, NOTIFICATIONS)).data!.notifications.nodes as { title: string; subject: unknown }[];
    expect(nodes.find((node) => node.title === titleOf("task_assigned", { title: "Given to Admin" }))?.subject).toBeNull();
  });

  it("refuses an empty or long title, an unknown person, and done: true with VALIDATION", async () => {
    expect((await save(founder, { title: " " })).errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["input", "title"] }]);
    expect((await save(founder, { title: "x".repeat(TASK_TITLE_MAX + 1) })).errors[0].reason).toBe("too_long");
    expect((await save(founder, { title: "Nobody", assigneeId: newId() })).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "assigneeId"] }]);
    expect((await save(founder, { title: "Done at once", done: true })).errors).toEqual([{ code: "VALIDATION", reason: "use_complete", field: ["input", "done"] }]);
  });

  it("refuses a record the person may not read with NOT_FOUND", async () => {
    const others = await lead(founderId, "Otto Other");
    expect((await save(logins.sam, { title: "Peek", subject: { type: "LEAD", id: others } })).errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["input", "subject", "id"] }]);
    expect((await save(founder, { title: "Ghost", subject: { type: "CUSTOMER", id: newId() } })).errors[0].code).toBe("NOT_FOUND");
  });

  it("answers an old version with CONFLICT and the current task", async () => {
    const task = await made(founder, { title: "Twice edited" });
    await made(founder, { title: "Twice edited" });
    expect((await save(founder, { title: "First edit" }, { id: task.id, version: task.version })).errors).toEqual([]);
    const late = await save(founder, { title: "Late edit" }, { id: task.id, version: task.version });
    expect(late.errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
    expect(late.task?.title).toBe("First edit");
  });
});

describe("who sees a task", () => {
  it("shows a task without a person to everyone who may read its record, and to no one else", async () => {
    const samsLead = await lead(members.sam, "Sally Sam");
    const task = await made(founder, { title: "Open for the lead", subject: { type: "LEAD", id: samsLead } });
    expect(await ids(logins.sam)).toContain(task.id);
    expect(await ids(logins.admin)).toContain(task.id);
    expect(await ids(logins.sid)).not.toContain(task.id);
    // HR may read tasks, but not leads.
    expect(await ids(logins.hr)).not.toContain(task.id);
  });

  it("gives a specialist only their own tasks, and makes their new tasks their own", async () => {
    const forSid = await made(founder, { title: "For Sid", assigneeId: members.sid });
    const noRecord = await made(founder, { title: "For anyone" });
    expect(await ids(logins.sam)).not.toContain(forSid.id);
    expect(await ids(logins.sam)).not.toContain(noRecord.id);
    expect(await ids(logins.sid)).toContain(forSid.id);
    expect(await ids(logins.hr)).toContain(noRecord.id);
    const own = await made(logins.sam, { title: "Sam's own", assigneeId: members.sid });
    expect(own.assignee?.id).toBe(members.sam);
    expect((await save(logins.sam, { title: "Take over" }, { id: forSid.id })).errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["id"] }]);
    expect((await run(logins.sam, TASK_COMPLETE, { id: forSid.id })).data!.taskComplete.errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["id"] }]);
  });
});

// #562: the late tasks of the dashboard come from the server, with the count of all of them.
describe("tasks due before a moment", () => {
  const LATE = `query($assigneeId: ID, $dueBefore: DateTime) { tasks(assigneeId: $assigneeId, done: false, dueBefore: $dueBefore, first: 2) { nodes { id } totalCount pageInfo { hasNextPage } } }`;

  it("lists the open tasks due before it, the one due longest ago first, and counts all of one's own", async () => {
    const now = Date.now();
    const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    const oldest = await made(logins.sid, { title: "Due three days ago", dueAt: at(-72) });
    const older = await made(logins.sid, { title: "Due a day ago", dueAt: at(-24) });
    const late = await made(logins.sid, { title: "Due an hour ago", dueAt: at(-1) });
    await made(logins.sid, { title: "Due tomorrow", dueAt: at(24) });
    await made(logins.sid, { title: "No due time" });
    const done = await made(logins.sid, { title: "Done, due two days ago", dueAt: at(-48) });
    expect((await run(logins.sid, TASK_COMPLETE, { id: done.id })).data!.taskComplete.errors).toEqual([]);

    const own = (await run(logins.sid, LATE, { assigneeId: members.sid, dueBefore: at(0) })).data!.tasks;
    expect(own).toEqual({ nodes: [{ id: oldest.id }, { id: older.id }], totalCount: 3, pageInfo: { hasNextPage: true } });
    expect(late.id).toBeTruthy();
    // The tasks of another person are counted only by themselves: some may be on records the reader cannot see.
    expect((await run(founder, LATE, { assigneeId: members.sid, dueBefore: at(0) })).data!.tasks.totalCount).toBeNull();
  });
});

// Issue #225: the person of a task may not read its record, so their page shows no record and sends none back.
describe("the record of a changed task", () => {
  it("stays when the person who cannot read it opens the task again or renames it, and goes only with subjectClear", async () => {
    const samsLead = await lead(members.sam, "Kept Kim");
    const task = await made(founder, { title: "Call Kim", assigneeId: members.sid, subject: { type: "LEAD", id: samsLead } });
    const seenBySid = (await list(logins.sid)).find((node) => node.id === task.id)!;
    expect(seenBySid.subject).toBeNull();
    expect((await run(logins.sid, TASK_COMPLETE, { id: task.id })).data!.taskComplete.errors).toEqual([]);

    expect((await save(logins.sid, { title: "Call Kim", subject: null, done: false }, { id: task.id })).errors).toEqual([]);
    expect((await save(logins.sid, { title: "Call Kim today" }, { id: task.id })).errors).toEqual([]);
    const kept = (await list(founder, { subject: { type: "LEAD", id: samsLead } })).find((node) => node.id === task.id)!;
    expect(kept).toMatchObject({ title: "Call Kim today", doneAt: null, subject: { type: "LEAD", id: samsLead } });

    // The record it already has is not checked again, so sending it back changes nothing.
    expect((await save(logins.sid, { title: "Call Kim today", subject: { type: "LEAD", id: samsLead } }, { id: task.id })).errors).toEqual([]);

    const both = await save(founder, { title: "Call Kim today", subject: { type: "LEAD", id: samsLead }, subjectClear: true }, { id: task.id });
    expect(both.errors).toEqual([{ code: "VALIDATION", reason: "conflicting", field: ["input", "subjectClear"] }]);
    const cleared = await save(founder, { title: "Call Kim today", subjectClear: true }, { id: task.id });
    expect(cleared.errors).toEqual([]);
    expect(cleared.task!.subject).toBeNull();
    expect(await ids(founder, { subject: { type: "LEAD", id: samsLead } })).not.toContain(task.id);
  });
});

describe("taskComplete", () => {
  it("finishes a task once, and taskSave with done: false opens it again", async () => {
    const task = await made(logins.sam, { title: "Finish and reopen" });
    const done = (await run(logins.sam, TASK_COMPLETE, { id: task.id })).data!.taskComplete;
    expect(done.errors).toEqual([]);
    expect(done.task.doneAt).not.toBeNull();
    const again = (await run(logins.sam, TASK_COMPLETE, { id: task.id })).data!.taskComplete;
    expect(again.task).toMatchObject({ doneAt: done.task.doneAt, version: done.task.version });
    expect(await ids(logins.sam, { done: true })).toContain(task.id);
    expect(await ids(logins.sam, { done: false })).not.toContain(task.id);
    const reopened = await save(logins.sam, { title: "Finish and reopen", done: false }, { id: task.id });
    expect(reopened.errors).toEqual([]);
    expect(reopened.task!.doneAt).toBeNull();
  });
});

describe("tasks of the system", () => {
  // Done when 3, for tasks.
  it("makes one task, one notice and one email for the same cause handled twice", async () => {
    const cause = newId();
    const context = { tenantId: company.id, actor: { type: "system" as const, id: null }, requestId: newId(), now: new Date(), can: () => true };
    const task = { cause, title: { key: "notifications.titles.chat_spike" as const }, assigneeId: members.admin };
    const first = await withTenant(company.id, (tx) => makeSystemTask({ ...context, tx }, task));
    const second = await withTenant(company.id, (tx) => makeSystemTask({ ...context, tx }, task));
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    const title = titleOf("chat_spike", {});
    const mine = (await list(logins.admin, { assigneeId: members.admin })).filter((entry) => entry.title === title);
    expect(mine).toHaveLength(1);
    expect(mine[0].createdBy).toEqual({ type: "SYSTEM", id: null, name: "ProRab" });
    expect(await notified(logins.admin, title)).toBe(1);
    const sender = createFakeEmailSender();
    await sendNotificationEmails(new Date(), sender, { tenantId: company.id });
    expect(sender.sent.filter((email) => email.to === logins.admin.email && email.subject === titleOf("task_assigned", { title }))).toHaveLength(1);
  });
});

describe("removing a member", () => {
  it("gives their open tasks to the member who takes over, and keeps the finished ones", async () => {
    const open = await made(founder, { title: "Open of the leaver", assigneeId: members.leaver });
    const finished = await made(founder, { title: "Finished of the leaver", assigneeId: members.leaver });
    expect((await run(founder, TASK_COMPLETE, { id: finished.id })).data!.taskComplete.errors).toEqual([]);
    expect((await run(founder, MEMBER_REMOVE, { id: members.leaver, reassignToId: members.admin })).data!.memberRemove.errors).toEqual([]);
    expect(await ids(logins.admin, { assigneeId: members.admin })).toContain(open.id);
    expect((await list(founder, { assigneeId: members.leaver })).map((task) => task.id)).toEqual([finished.id]);
  });
});
