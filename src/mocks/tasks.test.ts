import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

// PILOT-F9: the tasks mock answers as PILOT-B10 (#217) does, for the page of tasks and the tasks of records.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

interface Task {
  id: string;
  version: number;
  title: string;
  subject: { type: string; id: string; label: string } | null;
  assignee: { id: string; name: string } | null;
  dueAt: string | null;
  doneAt: string | null;
}
interface Payload {
  task: Task | null;
  errors: { code: string; reason: string | null; field: string[] | null }[];
}

const FIELDS = "id version title subject { type id label } assignee { id name } dueAt doneAt";
const LIST = `query($assigneeId: ID, $subject: SubjectInput, $done: Boolean) { tasks(assigneeId: $assigneeId, subject: $subject, done: $done) { nodes { ${FIELDS} } } }`;
const SAVE = `mutation($id: ID, $input: TaskInput!, $version: Int) { taskSave(id: $id, input: $input, version: $version) { task { ${FIELDS} } errors { code reason field } } }`;
const COMPLETE = `mutation($id: ID!, $version: Int) { taskComplete(id: $id, version: $version) { task { ${FIELDS} } errors { code reason field } } }`;
const ME = "{ me { id } }";

const list = async (variables: Record<string, unknown> = {}, role: RoleName = "Owner") => (await run<{ tasks: { nodes: Task[] } }>(LIST, variables, role)).tasks.nodes;
const save = async (variables: Record<string, unknown>, role: RoleName = "Owner") => (await run<{ taskSave: Payload }>(SAVE, variables, role)).taskSave;
const complete = async (variables: Record<string, unknown>, role: RoleName = "Owner") => (await run<{ taskComplete: Payload }>(COMPLETE, variables, role)).taskComplete;
const meOf = async (role: RoleName) => (await run<{ me: { id: string } }>(ME, {}, role)).me.id;

beforeEach(() => resetMock());

describe("tasks mock", () => {
  it("has the examples of alpha: mine with a late one, others, and a finished one", async () => {
    const me = await meOf("Owner");
    const mine = await list({ assigneeId: me, done: false });
    expect(mine.map((task) => task.title)).toEqual(expect.arrayContaining(["Decide about the late cancelling", "Call back about the price"]));
    expect(mine.some((task) => task.dueAt !== null && Date.parse(task.dueAt) < Date.now())).toBe(true);
    expect((await list({ done: false })).length).toBeGreaterThan(mine.length);
    expect((await list({ done: true })).map((task) => task.title)).toEqual(["Order filters for the van"]);
  });

  it("makes a task on a record, lists it with the record, finishes it once and opens it again", async () => {
    const customer = (await list({ done: false })).find((task) => task.subject?.type === "CUSTOMER")!.subject!;
    const made = await save({ input: { title: "  Bring the keys ", subject: { type: "CUSTOMER", id: customer.id }, dueAt: "2026-12-24T17:00:00Z" } });
    expect(made.errors).toEqual([]);
    expect(made.task).toMatchObject({ title: "Bring the keys", subject: { type: "CUSTOMER", id: customer.id, label: customer.label }, assignee: null, doneAt: null });
    expect((await list({ subject: { type: "CUSTOMER", id: customer.id }, done: false })).map((task) => task.title)).toContain("Bring the keys");

    const done = await complete({ id: made.task!.id, version: made.task!.version });
    expect(done.task?.doneAt).not.toBeNull();
    const again = await complete({ id: made.task!.id });
    expect(again.task?.version).toBe(done.task?.version);

    const old = await save({ id: made.task!.id, version: made.task!.version, input: { title: "Bring the keys", done: false } });
    expect(old.errors.map((error) => error.reason)).toEqual(["version_old"]);
    const reopened = await save({ id: made.task!.id, version: done.task!.version, input: { title: "Bring the keys", subject: { type: "CUSTOMER", id: customer.id }, done: false } });
    expect(reopened.task).toMatchObject({ doneAt: null, subject: { id: customer.id } });
  });

  it("refuses an empty title, done: true and a person who is not an active member", async () => {
    const refused = await save({ input: { title: " ", done: true } });
    expect(refused.errors.map((error) => [error.code, error.reason])).toEqual([
      ["VALIDATION", "required"],
      ["VALIDATION", "use_complete"],
    ]);
    const stranger = await save({ input: { title: "Call", assigneeId: "01960000-0000-7000-8000-00000000dead" } });
    expect(stranger.errors.map((error) => error.field)).toEqual([["input", "assigneeId"]]);
  });

  it("gives every task of a person with the range own to that person, and shows them only theirs and the tasks of no one", async () => {
    const me = await meOf("Specialist");
    const made = await save({ input: { title: "Check the pipe", assigneeId: null } }, "Specialist");
    expect(made.task?.assignee?.id).toBe(me);
    const seen = await list({ done: false }, "Specialist");
    expect(seen.every((task) => task.assignee === null || task.assignee.id === me)).toBe(true);
    expect(seen.map((task) => task.title)).not.toContain("Decide about the late cancelling");
  });

  it("tells a task of someone else from one that is not seen", async () => {
    const other = (await list({ done: false })).find((task) => task.title === "Give back $50.00")!;
    expect((await complete({ id: other.id }, "Specialist")).errors.map((error) => error.code)).toEqual(["NOT_FOUND"]);
  });
});

// #562: as the server, tasks due before a moment, the one due longest ago first, counted for one's own tasks.
describe("tasks due before a moment", () => {
  const LATE = `query($assigneeId: ID, $dueBefore: DateTime) { tasks(assigneeId: $assigneeId, done: false, dueBefore: $dueBefore, first: 1) { nodes { id dueAt } totalCount } }`;
  type Late = { tasks: { nodes: { id: string; dueAt: string }[]; totalCount: number | null } };

  it("lists the open tasks due before it, the one due longest ago first, and counts all of one's own", async () => {
    const me = await meOf("Owner");
    const now = new Date().toISOString();
    for (const hours of [-30, -5]) {
      expect((await save({ input: { title: `Late by ${hours}`, assigneeId: me, dueAt: new Date(Date.now() + hours * 3_600_000).toISOString() } })).errors).toEqual([]);
    }
    const late = (await list({ assigneeId: me, done: false })).filter((task) => task.dueAt !== null && task.dueAt < now);
    const answer = (await run<Late>(LATE, { assigneeId: me, dueBefore: now })).tasks;
    expect(answer.totalCount).toBe(late.length);
    expect(answer.nodes[0].dueAt).toBe(late.map((task) => task.dueAt).sort()[0]);
    expect((await run<Late>(LATE, { dueBefore: now })).tasks.totalCount).toBeNull();
  });
});
