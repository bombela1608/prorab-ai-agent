import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

// MVP-F5: the leads mock keeps the rules of MVP-B6 that the board and the lead page show.

async function run<Data = Record<string, never>>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

interface Lead {
  id: string;
  version: number;
  status: string;
  contactName: string | null;
  need: string | null;
  stage: { id: string };
  customer: { displayName: string } | null;
}
interface Payload {
  lead: Lead | null;
  errors: { code: string; reason: string | null }[];
}

const FIELDS = "id version status contactName need stage { id } customer { displayName }";
const BOARD = `{ pipelines { stages { id name leadStatus leadCount } } leadSources { id name } }`;
const COLUMN = `query($filter: LeadFilter, $sort: ListSort) { leads(filter: $filter, sort: $sort) { nodes { ${FIELDS} createdAt } totalCount } }`;
const SAVE = `mutation($id: ID, $input: LeadInput!, $version: Int) { leadSave(id: $id, input: $input, version: $version) { lead { ${FIELDS} } errors { code reason } } }`;
const MOVE = `mutation($id: ID!, $stageId: ID!, $version: Int) { leadMove(id: $id, stageId: $stageId, version: $version) { lead { ${FIELDS} } errors { code reason } } }`;
const LOSE = `mutation($id: ID!, $reason: String!) { leadLose(id: $id, reason: $reason) { lead { ${FIELDS} lostReason } errors { code reason } } }`;
const DISQUALIFY = `mutation($id: ID!, $reason: String!, $other: ID) { leadDisqualify(id: $id, reason: $reason, duplicateOfId: $other) { lead { ${FIELDS} } errors { code reason } } }`;
const REOPEN = `mutation($id: ID!) { leadReopen(id: $id) { lead { ${FIELDS} } errors { code reason } } }`;

async function board() {
  const data = await run<{ pipelines: { stages: { id: string; name: string; leadStatus: string; leadCount: number }[] }[]; leadSources: { id: string; name: string }[] }>(BOARD);
  const stage = (status: string) => data.pipelines[0].stages.find((entry) => entry.leadStatus === status)!;
  return { stages: data.pipelines[0].stages, stage, phone: data.leadSources.find((source) => source.name === "Phone")!.id };
}

async function leadNamed(name: string) {
  const data = await run<{ leads: { nodes: Lead[] } }>(COLUMN, { filter: { search: name } });
  return data.leads.nodes[0];
}

beforeEach(() => resetMock());

describe("leads mock", () => {
  it("has the stages and sources of a new company", async () => {
    const { stages } = await board();
    expect(stages.map((stage) => stage.name)).toEqual(["New", "Contacted", "Qualified", "Won", "Lost"]);
  });

  it("lists a column oldest first, and leaves disqualified leads out of the counts", async () => {
    const { stage } = await board();
    const data = await run<{ leads: { nodes: { contactName: string; createdAt: string }[] } }>(COLUMN, { filter: { stageId: stage("NEW").id, status: ["NEW"] }, sort: "OLDEST_FIRST" });
    expect(data.leads.nodes.map((lead) => lead.contactName)).toEqual(["Sam Ortiz", "Maria Perez", "J. Stone"]);
    expect(stage("NEW").leadCount).toBe(3);
  });

  it("makes at most one lead of a conversation, as the server does (#164)", async () => {
    const { phone } = await board();
    const { conversations } = await run<{ conversations: { nodes: { id: string; lead: { id: string } | null }[] } }>("{ conversations(first: 50) { nodes { id lead { id } } } }");
    const free = conversations.nodes.find((node) => !node.lead)!;
    const first = await run<{ leadSave: Payload }>(SAVE, { input: { sourceId: phone, contactName: "Ann", conversationId: free.id } });
    expect(first.leadSave.errors).toEqual([]);
    const second = await run<{ leadSave: Payload }>(SAVE, { input: { sourceId: phone, contactName: "Ann", conversationId: free.id } });
    expect(second.leadSave.errors).toEqual([{ code: "CONFLICT", reason: "conversation_has_lead" }]);
    expect(second.leadSave.lead?.id).toBe(first.leadSave.lead!.id);
  });

  it("needs a name, a phone or an email for a new lead, which starts in the first stage", async () => {
    const { stage, phone } = await board();
    const empty = await run<{ leadSave: Payload }>(SAVE, { input: { sourceId: phone, need: "Fix the roof" } });
    expect(empty.leadSave.errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
    const saved = await run<{ leadSave: Payload }>(SAVE, { input: { sourceId: phone, contactPhone: "+1 415 555 0170" } });
    expect(saved.leadSave.lead).toMatchObject({ status: "NEW", stage: { id: stage("NEW").id } });
  });

  it("moves with the one event to the status of the stage, and refuses other moves", async () => {
    const { stage } = await board();
    const maria = await leadNamed("Maria Perez");
    const moved = await run<{ leadMove: Payload }>(MOVE, { id: maria.id, stageId: stage("CONTACTED").id, version: maria.version });
    expect(moved.leadMove.lead).toMatchObject({ status: "CONTACTED", stage: { id: stage("CONTACTED").id } });
    const back = await run<{ leadMove: Payload }>(MOVE, { id: maria.id, stageId: stage("NEW").id });
    expect(back.leadMove.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
    const won = await run<{ leadMove: Payload }>(MOVE, { id: maria.id, stageId: stage("WON").id });
    expect(won.leadMove.errors[0].code).toBe("INVALID_TRANSITION");
  });

  it("refuses a move with an old version and gives the current lead", async () => {
    const { stage } = await board();
    const maria = await leadNamed("Maria Perez");
    await run(SAVE, { id: maria.id, version: maria.version, input: { sourceId: (await board()).phone, contactName: "Maria P.", need: maria.need } });
    const late = await run<{ leadMove: Payload }>(MOVE, { id: maria.id, stageId: stage("CONTACTED").id, version: maria.version });
    expect(late.leadMove.errors).toEqual([{ code: "CONFLICT", reason: "version_old" }]);
    expect(late.leadMove.lead).toMatchObject({ contactName: "Maria P.", status: "NEW" });
  });

  it("qualifies only with a need and a contact, and links the customer of the phone", async () => {
    const { stage, phone } = await board();
    const sam = await leadNamed("Sam Ortiz");
    const refused = await run<{ leadMove: Payload }>(MOVE, { id: sam.id, stageId: stage("QUALIFIED").id });
    expect(refused.leadMove.errors).toEqual([{ code: "GUARD_FAILED", reason: "need_missing" }]);

    const stone = await leadNamed("J. Stone");
    const qualified = await run<{ leadMove: Payload }>(MOVE, { id: stone.id, stageId: stage("QUALIFIED").id });
    expect(qualified.leadMove.lead).toMatchObject({ status: "QUALIFIED", customer: { displayName: "Jane Stone" } });

    const noContact = await run<{ leadSave: Payload }>(SAVE, { input: { sourceId: phone, contactName: "Walk-in", need: "Gutter cleaning" } });
    const missing = await run<{ leadMove: Payload }>(MOVE, { id: noContact.leadSave.lead!.id, stageId: stage("QUALIFIED").id });
    expect(missing.leadMove.errors).toEqual([{ code: "GUARD_FAILED", reason: "contact_missing" }]);
  });

  it("loses with a reason and opens a lost lead again as contacted", async () => {
    const { stage } = await board();
    const tom = await leadNamed("Tom Reed");
    const noReason = await run<{ leadLose: Payload }>(LOSE, { id: tom.id, reason: " " });
    expect(noReason.leadLose.errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
    const lost = await run<{ leadLose: Payload }>(LOSE, { id: tom.id, reason: "Too expensive" });
    expect(lost.leadLose.lead).toMatchObject({ status: "LOST", stage: { id: stage("LOST").id }, lostReason: "Too expensive" });
    const reopened = await run<{ leadReopen: Payload }>(REOPEN, { id: tom.id });
    expect(reopened.leadReopen.lead).toMatchObject({ status: "CONTACTED", stage: { id: stage("CONTACTED").id } });
  });

  it("disqualifies as spam, or as a duplicate of another lead, and the lead leaves the board", async () => {
    const maria = await leadNamed("Maria Perez");
    const stone = await leadNamed("J. Stone");
    const withoutOther = await run<{ leadDisqualify: Payload }>(DISQUALIFY, { id: stone.id, reason: "duplicate" });
    expect(withoutOther.leadDisqualify.errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
    const duplicate = await run<{ leadDisqualify: Payload }>(DISQUALIFY, { id: stone.id, reason: "duplicate", other: maria.id });
    expect(duplicate.leadDisqualify.lead?.status).toBe("DISQUALIFIED");
    const { stage } = await board();
    expect(stage("NEW").leadCount).toBe(2);
  });

  it("shows a specialist only the leads they own, and makes them the owner of a new one", async () => {
    const { phone } = await board();
    expect((await run<{ leads: { nodes: Lead[] } }>(COLUMN, {}, "Specialist")).leads.nodes).toEqual([]);
    await run(SAVE, { input: { sourceId: phone, contactName: "Own lead" } }, "Specialist");
    expect((await run<{ leads: { nodes: Lead[] } }>(COLUMN, {}, "Specialist")).leads.nodes.map((lead) => lead.contactName)).toEqual(["Own lead"]);
  });

  it("refuses a circle of three duplicates, as the server (#124)", async () => {
    const { phone } = await board();
    const make = async (name: string) => (await run<{ leadSave: Payload }>(SAVE, { input: { sourceId: phone, contactName: name, need: "X" } })).leadSave.lead!.id;
    const [a, b, c] = [await make("Ann Circle"), await make("Ben Circle"), await make("Cal Circle")];
    const disqualify = async (id: string, other: string) => (await run<{ leadDisqualify: Payload }>(DISQUALIFY, { id, reason: "duplicate", other })).leadDisqualify.errors;
    expect(await disqualify(a, b)).toEqual([]);
    await run(REOPEN, { id: a });
    expect(await disqualify(b, c)).toEqual([]);
    await run(REOPEN, { id: b });
    expect(await disqualify(c, a)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
  });
});

// PILOT-F7.D18: as the server, staleSince keeps the leads without activity since then, ordered by their last activity.
// #562: a note or task on a lead is activity, as on the server.
describe("leads without activity since a moment", () => {
  const STALE = "query($filter: LeadFilter) { leads(filter: $filter, sort: OLDEST_FIRST, first: 100) { totalCount nodes { id status lastActivityAt } } }";
  const OPEN = ["NEW", "CONTACTED", "QUALIFIED", "QUOTED"];
  type Answer = { leads: { totalCount: number; nodes: { id: string; status: string; lastActivityAt: string }[] } };

  it("leave out a lead active since then, and count what they list", async () => {
    const all = (await run<Answer>(STALE, { filter: { status: OPEN } })).leads.nodes;
    const newest = all.map((lead) => lead.lastActivityAt).sort().at(-1)!;
    const stale = (await run<Answer>(STALE, { filter: { staleSince: newest, status: OPEN } })).leads;
    expect(stale.nodes.every((lead) => lead.lastActivityAt < newest)).toBe(true);
    expect(stale.nodes.length).toBe(all.filter((lead) => lead.lastActivityAt < newest).length);
    expect(stale.totalCount).toBe(stale.nodes.length);
    expect(stale.nodes.map((lead) => lead.lastActivityAt)).toEqual([...stale.nodes.map((lead) => lead.lastActivityAt)].sort());
    expect(stale.nodes.some((lead) => lead.status === "WON" || lead.status === "LOST")).toBe(false);
  });

  it("leave out a lead once a task is added to it", async () => {
    const since = new Date().toISOString();
    const before = (await run<Answer>(STALE, { filter: { staleSince: since, status: OPEN } })).leads.nodes;
    expect(before.length).toBeGreaterThan(0);
    const { id } = before[0];
    const saved = await run<{ taskSave: { errors: unknown[] } }>("mutation($input: TaskInput!) { taskSave(input: $input) { errors { code } } }", { input: { title: "Call back", subject: { type: "LEAD", id } } });
    expect(saved.taskSave.errors).toEqual([]);
    const after = (await run<Answer>(STALE, { filter: { staleSince: since, status: OPEN } })).leads.nodes;
    expect(after.map((lead) => lead.id)).not.toContain(id);
  });
});
