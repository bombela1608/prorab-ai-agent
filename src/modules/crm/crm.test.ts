import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// MVP-B6, part CRM, through the staff endpoint with a session: customers, leads, notes, history and the timeline.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

const CUSTOMER = "customer { id displayName kind version contacts { kind value isPrimary } addresses { id label address { city } } owner { id } balance { amount } }";
const CUSTOMER_SAVE = `mutation($id: ID, $input: CustomerInput!, $version: Int) { customerSave(id: $id, input: $input, version: $version) { ${CUSTOMER} errors { code reason field } } }`;
const CUSTOMER_ARCHIVE = `mutation($id: ID!) { customerArchive(id: $id) { ${CUSTOMER} errors { code reason } } }`;
const CUSTOMERS = "query($filter: CustomerFilter) { customers(filter: $filter) { nodes { id displayName } totalCount } }";
const LEAD = "id status version allowedEvents contactName contactPhone contactEmail need lostReason stage { id name leadStatus } source { name } customer { id displayName } owner { id } estimatedValue { amount currency }";
const LEAD_SAVE = `mutation($id: ID, $input: LeadInput!, $version: Int) { leadSave(id: $id, input: $input, version: $version) { lead { ${LEAD} } errors { code reason field } } }`;
const LEAD_MOVE = `mutation($id: ID!, $stageId: ID!, $version: Int) { leadMove(id: $id, stageId: $stageId, version: $version) { lead { ${LEAD} } errors { code reason } } }`;
const LEAD_LOSE = `mutation($id: ID!, $reason: String!) { leadLose(id: $id, reason: $reason) { lead { ${LEAD} } errors { code reason field } } }`;
const LEAD_REOPEN = `mutation($id: ID!) { leadReopen(id: $id) { lead { ${LEAD} } errors { code reason } } }`;
const LEAD_QUALIFY = `mutation($id: ID!) { leadQualify(id: $id) { lead { ${LEAD} } errors { code reason } } }`;
const LEAD_DISQUALIFY = `mutation($id: ID!, $reason: String!, $other: ID) { leadDisqualify(id: $id, reason: $reason, duplicateOfId: $other) { lead { ${LEAD} } errors { code reason field } } }`;
const LEADS = `query($filter: LeadFilter, $sort: ListSort) { leads(filter: $filter, sort: $sort) { nodes { ${LEAD} } totalCount } }`;
const ONE_LEAD = `query($id: ID!) { lead(id: $id) { ${LEAD} } }`;
const BOARD = "{ pipelines { name stages { id name position leadStatus leadCount } } leadSources { id name kind active } }";
const NOTE_ADD = "mutation($subject: SubjectInput!, $body: String!) { noteAdd(subject: $subject, body: $body) { note { id body author { name } subject { type label } } errors { code reason } } }";
const NOTES = "query($subject: SubjectInput!) { notes(subject: $subject) { nodes { body author { name } } totalCount } }";
const HISTORY = "query($subject: SubjectInput!) { history(subject: $subject) { nodes { event to actor { name } reason } } }";
const TIMELINE = "query($id: ID!) { customerTimeline(customerId: $id) { nodes { kind title subject { type label } actor { name } } totalCount } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let stages: Record<string, string>;
let phoneSource: string;
const run = (query: string, variables: Record<string, unknown> = {}, login: TestLogin = founder) => staff(company.slug, login.cookie, query, variables);
const unique = () => Math.floor(Math.random() * 9_000_000 + 1_000_000).toString();
/** A US phone that no other test uses. */
const phone = () => `(415) 5${unique().slice(0, 2)}-${unique().slice(0, 4)}`;

async function newLead(fields: Record<string, unknown>, login: TestLogin = founder) {
  const answer = await run(LEAD_SAVE, { input: { sourceId: phoneSource, ...fields } }, login);
  expect(answer.data!.leadSave.errors).toEqual([]);
  return answer.data!.leadSave.lead;
}

beforeAll(async () => {
  founder = await createLogin(owner, "Lena Leads");
  company = await createStaffCompany(owner, founder);
  const board = (await run(BOARD)).data!;
  stages = Object.fromEntries(board.pipelines[0].stages.map((stage: { id: string; leadStatus: string }) => [stage.leadStatus, stage.id]));
  phoneSource = board.leadSources.find((source: { name: string }) => source.name === "Phone").id;
});

describe("a new company", () => {
  it("has one pipeline with the stages New to Lost and the five sources", async () => {
    const board = (await run(BOARD)).data!;
    expect(board.pipelines.map((pipeline: { name: string }) => pipeline.name)).toEqual(["Main pipeline"]);
    expect(board.pipelines[0].stages.map((stage: { name: string; leadStatus: string }) => `${stage.name}:${stage.leadStatus}`)).toEqual([
      "New:NEW",
      "Contacted:CONTACTED",
      "Qualified:QUALIFIED",
      "Quoted:QUOTED",
      "Won:WON",
      "Lost:LOST",
    ]);
    expect(board.leadSources.map((source: { name: string; kind: string }) => `${source.name}:${source.kind}`)).toEqual(["Phone:phone", "Email:email", "Website:manual", "Referral:manual", "Other:manual"]);
  });
});

describe("filters of the lists", () => {
  it("answer an id that is not an id with VALIDATION, not with an internal error", async () => {
    const customers = await run("query($filter: CustomerFilter) { customers(filter: $filter) { totalCount } }", { filter: { ownerId: "abc" } });
    expect(customers.errors?.[0].extensions?.code).toBe("VALIDATION");
    for (const filter of [{ stageId: "abc" }, { ownerId: "abc" }, { sourceId: "abc" }]) {
      expect((await run("query($filter: LeadFilter) { leads(filter: $filter) { totalCount } }", { filter })).errors?.[0].extensions?.code).toBe("VALIDATION");
    }
  });
});

describe("customers", () => {
  it("keep phones as E.164 and emails in lower case, and a known phone gives the other customer", async () => {
    const number = phone();
    const saved = await run(CUSTOMER_SAVE, {
      input: {
        kind: "PERSON",
        displayName: "Jane Stone",
        contacts: [
          { kind: "PHONE", value: number },
          { kind: "EMAIL", value: " Jane.Stone@Example.COM " },
        ],
        addresses: [{ label: "Home", address: { line1: "12 Pine St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" } }],
      },
    });
    const customer = saved.data!.customerSave.customer;
    expect(customer.contacts).toEqual([
      { kind: "EMAIL", value: "Jane.Stone@Example.COM", isPrimary: true },
      { kind: "PHONE", value: number, isPrimary: true },
    ]);
    const stored = await owner.customerContact.findMany({ where: { customerId: customer.id }, orderBy: { kind: "asc" } });
    expect(stored.map((contact) => contact.valueNormalized)).toEqual(["jane.stone@example.com", `+1${number.replace(/\D/g, "")}`]);
    expect(customer.balance).toEqual({ amount: "0" });

    const again = await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "J. Stone", contacts: [{ kind: "PHONE", value: `+1${number.replace(/\D/g, "")}` }] } });
    expect(again.data!.customerSave).toMatchObject({ customer: { id: customer.id, displayName: "Jane Stone" }, errors: [{ code: "CONFLICT", reason: "customer_known" }] });

    const bad = await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Bad", contacts: [{ kind: "PHONE", value: "12" }] } });
    expect(bad.data!.customerSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "contacts", "0", "value"] }]);
  });

  it("are found by parts of name, phone and email, and leave lists and search when archived", async () => {
    const number = phone();
    const saved = (await run(CUSTOMER_SAVE, { input: { kind: "COMPANY", displayName: "Oak Dental Office", contacts: [{ kind: "PHONE", value: number }, { kind: "EMAIL", value: "front@oakdental.example" }] } })).data!.customerSave.customer;
    for (const search of ["dental", number.replace(/\D/g, "").slice(-6), "oakdental"]) {
      const found = await run(CUSTOMERS, { filter: { search } });
      expect(found.data!.customers.nodes.map((node: { id: string }) => node.id)).toContain(saved.id);
    }
    const archived = await run(CUSTOMER_ARCHIVE, { id: saved.id });
    expect(archived.data!.customerArchive.errors).toEqual([]);
    expect((await owner.customer.findUniqueOrThrow({ where: { id: saved.id } })).archivedAt).not.toBeNull();
    const after = await run(CUSTOMERS, { filter: { search: "dental" } });
    expect(after.data!.customers.nodes.map((node: { id: string }) => node.id)).not.toContain(saved.id);
    const page = await run(`query($id: ID!) { customer(id: $id) { id } }`, { id: saved.id });
    expect(page.data!.customer.id).toBe(saved.id);
  });
});

describe("leads", () => {
  it("link only a customer that can be chosen, not one that is archived", async () => {
    const gone = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Archie Archived" } })).data!.customerSave.customer;
    expect((await run("mutation($id: ID!) { customerArchive(id: $id) { errors { code } } }", { id: gone.id })).data!.customerArchive.errors).toEqual([]);
    const answer = await run(LEAD_SAVE, { input: { sourceId: phoneSource, contactName: "Lee Link", customerId: gone.id } });
    expect(answer.data!.leadSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "customerId"] }]);

    // A lead linked before the archive still saves with its customer.
    const kept = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Kim Kept" } })).data!.customerSave.customer;
    const lead = await newLead({ contactName: "Kim", customerId: kept.id });
    await run("mutation($id: ID!) { customerArchive(id: $id) { errors { code } } }", { id: kept.id });
    const again = await run(LEAD_SAVE, { id: lead.id, input: { sourceId: phoneSource, contactName: "Kim K", customerId: kept.id } });
    expect(again.data!.leadSave.errors).toEqual([]);
  });

  it("need a name, a phone or an email, and start in the first stage", async () => {
    const empty = await run(LEAD_SAVE, { input: { sourceId: phoneSource, need: "Roof" } });
    expect(empty.data!.leadSave.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["input", "contactName"] }]);
    const lead = await newLead({ contactPhone: "415 555 0170", estimatedValue: { amount: "40000", currency: "USD" } });
    expect(lead).toMatchObject({ status: "NEW", contactPhone: "+14155550170", stage: { name: "New" }, source: { name: "Phone" }, estimatedValue: { amount: "40000", currency: "USD" } });
    expect(lead.allowedEvents).toEqual(["contact_made", "qualified", "lead_lost", "disqualified"]);
  });

  it("move with the one event that leads to the stage, and refuse other moves", async () => {
    const lead = await newLead({ contactName: "Maria Perez", need: "Leaking pipe" });
    const moved = await run(LEAD_MOVE, { id: lead.id, stageId: stages.CONTACTED, version: lead.version });
    expect(moved.data!.leadMove.lead).toMatchObject({ status: "CONTACTED", stage: { name: "Contacted" } });
    const back = await run(LEAD_MOVE, { id: lead.id, stageId: stages.NEW });
    expect(back.data!.leadMove).toMatchObject({ lead: { status: "CONTACTED" }, errors: [{ code: "INVALID_TRANSITION", reason: null }] });
    const won = await run(LEAD_MOVE, { id: lead.id, stageId: stages.WON });
    expect(won.data!.leadMove.errors[0].code).toBe("INVALID_TRANSITION");
    const late = await run(LEAD_MOVE, { id: lead.id, stageId: stages.QUALIFIED, version: lead.version });
    expect(late.data!.leadMove.errors).toEqual([{ code: "CONFLICT", reason: "version_old" }]);
    const history = await run(HISTORY, { subject: { type: "LEAD", id: lead.id } });
    expect(history.data!.history.nodes.map((entry: { event: string; actor: { name: string } }) => `${entry.event}:${entry.actor.name}`)).toEqual(["contact_made:Lena Leads", "created:Lena Leads"]);
  });

  it("qualify only with a need and a contact, and link the customer of the phone or create one", async () => {
    const noNeed = await newLead({ contactName: "Sam Ortiz", contactPhone: phone() });
    const refused = await run(LEAD_MOVE, { id: noNeed.id, stageId: stages.QUALIFIED });
    expect(refused.data!.leadMove.errors).toEqual([{ code: "GUARD_FAILED", reason: "need_missing" }]);
    const noContact = await newLead({ contactName: "Walk-in", need: "Gutters" });
    expect((await run(LEAD_QUALIFY, { id: noContact.id })).data!.leadQualify.errors).toEqual([{ code: "GUARD_FAILED", reason: "contact_missing" }]);

    const number = phone();
    const known = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Rachel Cole", contacts: [{ kind: "PHONE", value: number }] } })).data!.customerSave.customer;
    const lead = await newLead({ contactName: "R. Cole", contactPhone: number, need: "Bathroom remodel" });
    const qualified = await run(LEAD_MOVE, { id: lead.id, stageId: stages.QUALIFIED });
    expect(qualified.data!.leadMove.lead).toMatchObject({ status: "QUALIFIED", stage: { name: "Qualified" }, customer: { id: known.id, displayName: "Rachel Cole" } });

    const unknown = await newLead({ contactName: "Tom Reed", contactEmail: "Tom@Reed.example", need: "New outlet" });
    const made = await run(LEAD_QUALIFY, { id: unknown.id });
    expect(made.data!.leadQualify.lead).toMatchObject({ status: "QUALIFIED", contactEmail: "tom@reed.example", customer: { displayName: "Tom Reed" } });
  });

  it("are lost with a reason, open again as contacted, and leave the board when they are not a request", async () => {
    const lead = await newLead({ contactName: "Hill Cafe", need: "Grease trap" });
    expect((await run(LEAD_LOSE, { id: lead.id, reason: "  " })).data!.leadLose.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["reason"] }]);
    const lost = await run(LEAD_LOSE, { id: lead.id, reason: "Chose another company" });
    expect(lost.data!.leadLose.lead).toMatchObject({ status: "LOST", lostReason: "Chose another company", stage: { name: "Lost" } });
    const reopened = await run(LEAD_REOPEN, { id: lead.id });
    expect(reopened.data!.leadReopen.lead).toMatchObject({ status: "CONTACTED", lostReason: null, stage: { name: "Contacted" } });

    const before = (await run(BOARD)).data!.pipelines[0].stages.find((stage: { leadStatus: string }) => stage.leadStatus === "NEW").leadCount;
    const spam = await newLead({ contactPhone: phone() });
    const original = await newLead({ contactName: "Original" });
    const withoutOther = await run(LEAD_DISQUALIFY, { id: spam.id, reason: "duplicate" });
    expect(withoutOther.data!.leadDisqualify.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["duplicateOfId"] }]);
    const duplicate = await run(LEAD_DISQUALIFY, { id: spam.id, reason: "duplicate", other: original.id });
    expect(duplicate.data!.leadDisqualify.lead).toMatchObject({ status: "DISQUALIFIED", stage: { name: "New" }, allowedEvents: [] });
    const after = (await run(BOARD)).data!.pipelines[0].stages.find((stage: { leadStatus: string }) => stage.leadStatus === "NEW").leadCount;
    expect(after).toBe(before + 1);
    const history = await run(HISTORY, { subject: { type: "LEAD", id: spam.id } });
    expect(history.data!.history.nodes[0]).toMatchObject({ event: "disqualified", reason: "duplicate" });
  });

  it("are listed oldest first for the board, and found by name, phone and need", async () => {
    const first = await newLead({ contactName: "Board One", need: "Window cleaning" });
    const second = await newLead({ contactName: "Board Two", contactPhone: "415 555 0181" });
    const oldest = await run(LEADS, { filter: { stageId: stages.NEW, search: "Board" }, sort: "OLDEST_FIRST" });
    expect(oldest.data!.leads.nodes.map((lead: { id: string }) => lead.id)).toEqual([first.id, second.id]);
    for (const search of ["window", "5550181", "board two"]) {
      expect((await run(LEADS, { filter: { search } })).data!.leads.totalCount).toBeGreaterThan(0);
    }
  });
});

// PILOT-F7.D18 (#528), "Done when": a lead active 2 days ago is not listed and one active 4 days ago is; a lead with a
// won or lost stage is never listed when the open statuses are asked for; the count equals the list. #562: by the last
// activity, not the last change of the row.
describe("leads without activity since a moment", () => {
  it("are those active before it, the oldest activity first, with their count", async () => {
    const DAY_MS = 86_400_000;
    const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
    const four = await newLead({ contactName: "Flo Four" });
    const two = await newLead({ contactName: "Tia Two" });
    const six = await newLead({ contactName: "Sid Six" });
    const lost = await newLead({ contactName: "Lou Lost" });
    expect((await run(LEAD_LOSE, { id: lost.id, reason: "Price" })).data!.leadLose.errors).toEqual([]);
    for (const [lead, days] of [[four, 4], [two, 2], [six, 6], [lost, 5]] as const) await owner.lead.update({ where: { id: lead.id }, data: { lastActivityAt: ago(days) } });
    const filter = { staleSince: ago(3).toISOString(), status: ["NEW", "CONTACTED", "QUALIFIED", "QUOTED"] };
    const answer = (await run(LEADS, { filter, sort: "OLDEST_FIRST" })).data!.leads as { nodes: { contactName: string }[]; totalCount: number };
    const names = answer.nodes.map((lead) => lead.contactName);
    expect(names.indexOf("Sid Six")).toBeLessThan(names.indexOf("Flo Four"));
    expect(names).toContain("Flo Four");
    expect(names).not.toContain("Tia Two");
    expect(names).not.toContain("Lou Lost");
    expect(answer.totalCount).toBe(answer.nodes.length);
  });
});

// #562: "Add task" on the dashboard did not clear the lead, because a task did not change the row of the lead.
describe("the last activity of a lead", () => {
  const TASK_SAVE = "mutation($input: TaskInput!) { taskSave(input: $input) { task { id } errors { code } } }";
  const TASK_COMPLETE = "mutation($id: ID!) { taskComplete(id: $id) { errors { code } } }";
  const ACTIVITY = "query($id: ID!) { lead(id: $id) { lastActivityAt } }";
  const old = new Date(Date.now() - 5 * 86_400_000);
  const activity = async (id: string) => Date.parse((await run(ACTIVITY, { id })).data!.lead.lastActivityAt);
  const aged = async (id: string) => {
    await owner.lead.update({ where: { id }, data: { lastActivityAt: old } });
    expect(await activity(id)).toBe(old.getTime());
  };

  it("starts when the lead is made, and moves with a change, a move of its status, a note, a task made or done", async () => {
    const before = Date.now();
    const lead = await newLead({ contactName: "Al Active", contactPhone: phone(), need: "Gutter" });
    expect(await activity(lead.id)).toBeGreaterThanOrEqual(before - 1000);

    await aged(lead.id);
    expect((await run(LEAD_SAVE, { id: lead.id, input: { sourceId: phoneSource, contactName: "Al Active", need: "Gutters" } })).data!.leadSave.errors).toEqual([]);
    expect(await activity(lead.id)).toBeGreaterThan(old.getTime());

    await aged(lead.id);
    expect((await run(NOTE_ADD, { subject: { type: "LEAD", id: lead.id }, body: "Left a voicemail." })).data!.noteAdd.errors).toEqual([]);
    expect(await activity(lead.id)).toBeGreaterThan(old.getTime());

    await aged(lead.id);
    const task = (await run(TASK_SAVE, { input: { title: "Call again", subject: { type: "LEAD", id: lead.id } } })).data!.taskSave;
    expect(task.errors).toEqual([]);
    expect(await activity(lead.id)).toBeGreaterThan(old.getTime());

    await aged(lead.id);
    expect((await run(TASK_COMPLETE, { id: task.task.id })).data!.taskComplete.errors).toEqual([]);
    expect(await activity(lead.id)).toBeGreaterThan(old.getTime());

    await aged(lead.id);
    expect((await run(LEAD_LOSE, { id: lead.id, reason: "Price" })).data!.leadLose.errors).toEqual([]);
    expect(await activity(lead.id)).toBeGreaterThan(old.getTime());
  });

  it("stays with a note or task on another record", async () => {
    const lead = await newLead({ contactName: "Bo Quiet" });
    await aged(lead.id);
    const customer = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Someone Else" } })).data!.customerSave.customer.id;
    expect((await run(NOTE_ADD, { subject: { type: "CUSTOMER", id: customer }, body: "Not about the lead." })).data!.noteAdd.errors).toEqual([]);
    expect((await run(TASK_SAVE, { input: { title: "Elsewhere", subject: { type: "CUSTOMER", id: customer } } })).data!.taskSave.errors).toEqual([]);
    expect(await activity(lead.id)).toBe(old.getTime());
  });
});

describe("a specialist", () => {
  // MVP-B6, done when 5, for leads and customers. Orders follow in their part.
  it("owns the leads and customers they create, opens them, and sees no others", async () => {
    const specialist = await createLogin(owner, "Dina Roy");
    const { membershipId } = await addMember(owner, company.id, specialist, "specialist");
    const lead = await newLead({ contactName: "Own lead", contactPhone: phone(), need: "Fence" }, specialist);
    expect(lead.owner).toEqual({ id: membershipId });
    const customer = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Own customer" } }, specialist)).data!.customerSave.customer;
    expect(customer.owner).toEqual({ id: membershipId });
    expect((await run(ONE_LEAD, { id: lead.id }, specialist)).data!.lead.id).toBe(lead.id);
    expect((await run(`query($id: ID!) { customer(id: $id) { id } }`, { id: customer.id }, specialist)).data!.customer.id).toBe(customer.id);

    const others = await run(LEADS, {}, specialist);
    expect(others.data!.leads.nodes.map((node: { id: string }) => node.id)).toEqual([lead.id]);
    const foreign = await newLead({ contactName: "Not theirs" });
    expect((await run(ONE_LEAD, { id: foreign.id }, specialist)).data!.lead).toBeNull();
    expect((await run(HISTORY, { subject: { type: "LEAD", id: foreign.id } }, specialist)).data!.history.nodes).toEqual([]);
    expect((await run(HISTORY, { subject: { type: "LEAD", id: lead.id } }, specialist)).data!.history.nodes).toHaveLength(1);
    const move = await run(LEAD_MOVE, { id: foreign.id, stageId: stages.CONTACTED }, specialist);
    expect(move.data!.leadMove.errors).toEqual([{ code: "NOT_FOUND", reason: null }]);
  });
});

describe("the timeline of a customer", () => {
  it("refuses an unknown cursor instead of starting again at the first page", async () => {
    const customer = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Tim Timeline" } })).data!.customerSave.customer;
    const query = "query($id: ID!, $after: String) { customerTimeline(customerId: $id, after: $after) { nodes { kind } } }";
    const answer = await run(query, { id: customer.id, after: "01960000-0000-7000-8000-0000000000aa" });
    expect(answer.errors?.[0].extensions?.code).toBe("VALIDATION");
  });
});

describe("a duplicate lead", () => {
  it("names only another lead that the person may read, and never one that is a duplicate of it", async () => {
    const specialist = await createLogin(owner, "Dora Dup");
    await addMember(owner, company.id, specialist, "specialist");
    const own = await newLead({ contactName: "Own one", contactPhone: phone(), need: "Tiles" }, specialist);
    const foreign = await newLead({ contactName: "Foreign one", need: "Tiles" });
    const asSpecialist = await run(LEAD_DISQUALIFY, { id: own.id, reason: "duplicate", other: foreign.id }, specialist);
    expect(asSpecialist.data!.leadDisqualify.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["duplicateOfId"] }]);

    const first = await newLead({ contactName: "First", need: "Roof" });
    const second = await newLead({ contactName: "Second", need: "Roof" });
    expect((await run(LEAD_DISQUALIFY, { id: second.id, reason: "duplicate", other: first.id })).data!.leadDisqualify.errors).toEqual([]);
    await run("mutation($id: ID!) { leadReopen(id: $id) { errors { code } } }", { id: second.id });
    const circle = await run(LEAD_DISQUALIFY, { id: first.id, reason: "duplicate", other: second.id });
    expect(circle.data!.leadDisqualify.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["duplicateOfId"] }]);
  });
});

// C-06 of the security review: a lead shows and links only customers that the person may read.
describe("a specialist qualifying a lead", () => {
  it("never reaches a customer of others through the lead", async () => {
    const specialist = await createLogin(owner, "Sven Seller");
    const { membershipId } = await addMember(owner, company.id, specialist, "specialist");
    const number = phone();
    const other = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Xena Other", contacts: [{ kind: "PHONE", value: number }] } })).data!.customerSave.customer;

    // A lead with the phone of the customer of others gets a new customer of its own.
    const lead = await newLead({ contactName: "Xena", contactPhone: number, need: "Gutter" }, specialist);
    const qualified = (await run(LEAD_QUALIFY, { id: lead.id }, specialist)).data!.leadQualify.lead;
    expect(qualified.customer.id).not.toBe(other.id);
    expect((await run(`query($id: ID!) { customer(id: $id) { owner { id } } }`, { id: qualified.customer.id }, specialist)).data!.customer.owner).toEqual({ id: membershipId });

    // A lead of the specialist that the office linked to the customer does not show this customer to them.
    const linked = await newLead({ contactName: "Linked", customerId: other.id, ownerId: membershipId, need: "Roof" });
    expect((await run(ONE_LEAD, { id: linked.id }, specialist)).data!.lead).toMatchObject({ id: linked.id, customer: null });
    expect((await run(ONE_LEAD, { id: linked.id })).data!.lead.customer).toMatchObject({ id: other.id });
  });
});

describe("notes and the timeline", () => {
  it("add notes that cannot be empty, and join leads and notes on the timeline of the customer", async () => {
    const number = phone();
    const lead = await newLead({ contactName: "Kim Moss", contactPhone: number, need: "Water heater" });
    expect((await run(NOTE_ADD, { subject: { type: "LEAD", id: lead.id }, body: " " })).data!.noteAdd.errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
    const note = await run(NOTE_ADD, { subject: { type: "LEAD", id: lead.id }, body: "Prefers mornings" });
    expect(note.data!.noteAdd.note).toMatchObject({ body: "Prefers mornings", author: { name: "Lena Leads" }, subject: { type: "LEAD", label: "Kim Moss" } });
    expect((await run(NOTES, { subject: { type: "LEAD", id: lead.id } })).data!.notes).toEqual({ nodes: [{ body: "Prefers mornings", author: { name: "Lena Leads" } }], totalCount: 1 });

    const qualified = (await run(LEAD_QUALIFY, { id: lead.id })).data!.leadQualify.lead;
    await run(NOTE_ADD, { subject: { type: "CUSTOMER", id: qualified.customer.id }, body: "Gate code 1234" });
    const timeline = await run(TIMELINE, { id: qualified.customer.id });
    expect(timeline.data!.customerTimeline.nodes.map((entry: { kind: string; title: string }) => `${entry.kind}:${entry.title}`)).toEqual([
      "note:Gate code 1234",
      "lead.status:Lead: Qualified",
      "note:Prefers mornings",
      "lead.created:Lead created",
    ]);
  });

  // S-01 of the security review: a note on a record needs the manage permission of the record.
  it("are added only by people who may change the record", async () => {
    const lead = await newLead({ contactName: "Noel Note", contactPhone: phone(), need: "Roof" });
    const customer = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Nora Note" } })).data!.customerSave.customer;
    const hr = await createLogin(owner, "Hugo HR");
    await addMember(owner, company.id, hr, "hr");
    const finance = await createLogin(owner, "Fay Finance");
    await addMember(owner, company.id, finance, "finance");
    const notFound = [{ code: "NOT_FOUND", reason: null }];
    expect((await run(NOTE_ADD, { subject: { type: "LEAD", id: lead.id }, body: "From HR" }, hr)).data!.noteAdd.errors).toEqual(notFound);
    expect((await run(NOTE_ADD, { subject: { type: "CUSTOMER", id: customer.id }, body: "From HR" }, hr)).data!.noteAdd.errors).toEqual(notFound);
    expect((await run(NOTE_ADD, { subject: { type: "CUSTOMER", id: customer.id }, body: "From finance" }, finance)).data!.noteAdd.errors).toEqual(notFound);
    expect((await run(NOTES, { subject: { type: "LEAD", id: lead.id } }, hr)).data!.notes.totalCount).toBe(0);
    expect((await run(NOTES, { subject: { type: "CUSTOMER", id: customer.id } })).data!.notes.totalCount).toBe(0);
  });
});

describe("leads and customers, #124", () => {
  /** Runs a test while a role lacks a permission, and gives it back after. */
  async function without(role: string, permission: string, body: () => Promise<void>) {
    const { id: roleId } = await owner.role.findFirstOrThrow({ where: { tenantId: company.id, key: role } });
    const removed = await owner.rolePermission.findFirstOrThrow({ where: { tenantId: company.id, roleId, permission } });
    await owner.rolePermission.delete({ where: { id: removed.id } });
    try {
      await body();
    } finally {
      await owner.rolePermission.create({ data: { id: removed.id, tenantId: removed.tenantId, roleId: removed.roleId, permission: removed.permission, scope: removed.scope } });
    }
  }

  it("lets two customers of different ranges that share a phone keep saving their contacts", async () => {
    const specialist = await createLogin(owner, "Pia Phone");
    await addMember(owner, company.id, specialist, "specialist");
    const number = phone();
    const other = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Pat Shared", contacts: [{ kind: "PHONE", value: number }] } })).data!.customerSave.customer;
    const lead = await newLead({ contactName: "Pat", contactPhone: number, need: "Deck" }, specialist);
    const own = (await run(LEAD_QUALIFY, { id: lead.id }, specialist)).data!.leadQualify.lead.customer;
    expect(own.id).not.toBe(other.id);
    const contacts = [{ kind: "PHONE", value: number }];
    expect((await run(CUSTOMER_SAVE, { id: other.id, input: { kind: "PERSON", displayName: "Pat Shared", contacts } })).data!.customerSave.errors).toEqual([]);
    expect((await run(CUSTOMER_SAVE, { id: own.id, input: { kind: "PERSON", displayName: "Pat", contacts } }, specialist)).data!.customerSave.errors).toEqual([]);
    // A phone new to a customer is still checked.
    const third = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Third" } })).data!.customerSave.customer;
    expect((await run(CUSTOMER_SAVE, { id: third.id, input: { kind: "PERSON", displayName: "Third", contacts } })).data!.customerSave.errors).toEqual([{ code: "CONFLICT", reason: "customer_known", field: ["input", "contacts"] }]);
  });

  it("answers a known phone to a role without customer.read with the reason, not with FORBIDDEN", async () => {
    const number = phone();
    await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Known One", contacts: [{ kind: "PHONE", value: number }] } });
    const operator = await createLogin(owner, "Olga Ops");
    await addMember(owner, company.id, operator, "operations");
    await without("operations", "customer.read", async () => {
      const answer = await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Known Two", contacts: [{ kind: "PHONE", value: number }] } }, operator);
      expect(answer.errors).toBeUndefined();
      expect(answer.data!.customerSave).toEqual({ customer: null, errors: [{ code: "CONFLICT", reason: "customer_known", field: ["input", "contacts"] }] });
    });
  });

  it("moves a lead only to a stage of its own pipeline", async () => {
    const lead = await newLead({ contactName: "Pipe Lead", contactPhone: phone(), need: "Pool" });
    const pipelineId = crypto.randomUUID();
    const stageId = crypto.randomUUID();
    await owner.pipeline.create({ data: { id: pipelineId, tenantId: company.id, name: `Other ${unique()}` } });
    await owner.pipelineStage.create({ data: { id: stageId, tenantId: company.id, pipelineId, name: "Other new", position: 0, leadStatus: "new" } });
    try {
      const answer = await run(LEAD_MOVE, { id: lead.id, stageId });
      expect(answer.data!.leadMove.errors).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    } finally {
      await owner.pipelineStage.delete({ where: { id: stageId } });
      await owner.pipeline.delete({ where: { id: pipelineId } });
    }
  });

  it("refuses a circle of three duplicates, and disqualifies without lead.read", async () => {
    const [a, b, c] = [await newLead({ contactName: "A", need: "X" }), await newLead({ contactName: "B", need: "X" }), await newLead({ contactName: "C", need: "X" })];
    const reopen = (id: string) => run("mutation($id: ID!) { leadReopen(id: $id) { errors { code } } }", { id });
    expect((await run(LEAD_DISQUALIFY, { id: a.id, reason: "duplicate", other: b.id })).data!.leadDisqualify.errors).toEqual([]);
    await reopen(a.id);
    expect((await run(LEAD_DISQUALIFY, { id: b.id, reason: "duplicate", other: c.id })).data!.leadDisqualify.errors).toEqual([]);
    await reopen(b.id);
    const circle = await run(LEAD_DISQUALIFY, { id: c.id, reason: "duplicate", other: a.id });
    expect(circle.data!.leadDisqualify.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["duplicateOfId"] }]);

    const operator = await createLogin(owner, "Otis Ops");
    await addMember(owner, company.id, operator, "operations");
    const lone = await newLead({ contactName: "Lone", need: "Y" });
    const spam = await newLead({ contactName: "Spam", need: "Y" });
    await without("operations", "lead.read", async () => {
      const answer = await run("mutation($id: ID!, $other: ID) { leadDisqualify(id: $id, reason: \"duplicate\", duplicateOfId: $other) { errors { code reason field } } }", { id: spam.id, other: lone.id }, operator);
      expect(answer.errors).toBeUndefined();
      expect(answer.data!.leadDisqualify.errors).toEqual([]);
    });
  });

  it("answers a change of a lead outside the range with NOT_FOUND before it checks the customer", async () => {
    const specialist = await createLogin(owner, "Gus Guess");
    await addMember(owner, company.id, specialist, "specialist");
    const customer = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Guessed" } })).data!.customerSave.customer;
    const foreign = await newLead({ contactName: "Foreign", customerId: customer.id, need: "Z" });
    const answer = await run(LEAD_SAVE, { id: foreign.id, input: { sourceId: phoneSource, contactName: "Foreign", customerId: crypto.randomUUID() } }, specialist);
    expect(answer.data!.leadSave.errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["id"] }]);
  });

  it("pages the timeline on when the last entry shown left the list", async () => {
    const customer = (await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: "Paula Pages" } })).data!.customerSave.customer;
    for (const body of ["one", "two", "three"]) await run(NOTE_ADD, { subject: { type: "CUSTOMER", id: customer.id }, body });
    const query = "query($id: ID!, $after: String) { customerTimeline(customerId: $id, first: 1, after: $after) { nodes { id title } pageInfo { endCursor } } }";
    const page = (await run(query, { id: customer.id })).data!.customerTimeline;
    expect(page.nodes.map((node: { title: string }) => node.title)).toEqual(["three"]);
    await owner.note.delete({ where: { id: page.nodes[0].id } });
    const next = await run(query, { id: customer.id, after: page.pageInfo.endCursor });
    expect(next.errors).toBeUndefined();
    expect(next.data!.customerTimeline.nodes.map((node: { title: string }) => node.title)).toEqual(["two"]);
  });
});
