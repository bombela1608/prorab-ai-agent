import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// PILOT-B6.1: shifts, skills and the skills a service needs, through the staff endpoint with a session.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

const HOUR_MS = 3_600_000;
const SHIFT = "id version startsAt endsAt employee { id } location { id }";
const SHIFT_SAVE = `mutation($id: ID, $employeeId: ID!, $locationId: ID!, $startsAt: DateTime!, $endsAt: DateTime!, $version: Int) {
  shiftSave(id: $id, employeeId: $employeeId, locationId: $locationId, startsAt: $startsAt, endsAt: $endsAt, version: $version) { shift { ${SHIFT} } errors { code reason field } } }`;
const SHIFTS = `query($period: DateTimeRange!, $employeeIds: [ID!]) { shifts(period: $period, employeeIds: $employeeIds) { ${SHIFT} } }`;
const SHIFT_DELETE = "mutation($id: ID!) { shiftDelete(id: $id) { deletedId errors { code } } }";
const SKILL_SAVE = "mutation($id: ID, $name: String!, $version: Int) { skillSave(id: $id, name: $name, version: $version) { skill { id name version } errors { code reason field } } }";
const SKILLS = "query { skills { id name } }";
const SKILLS_SET = "mutation($employeeId: ID!, $skillIds: [ID!]!) { employeeSkillsSet(employeeId: $employeeId, skillIds: $skillIds) { employee { id skills { name } } errors { code field } } }";
const EMPLOYEES = "query { employees(first: 50) { nodes { id skills { name } } } }";
const ITEM = "id requirements { skill { id name } resourceKind quantity }";
const SERVICE_SAVE = `mutation($id: ID, $input: CatalogItemInput!) { catalogItemSave(id: $id, input: $input) { catalogItem { ${ITEM} } errors { code reason field } } }`;
const SERVICES = `query { catalogItems(first: 50) { nodes { ${ITEM} } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
const run = (query: string, variables: Record<string, unknown> = {}, cookie = founder.cookie) => staff(company.slug, cookie, query, variables);

/** An hour from now on, at whole hours, as an ISO instant: shifts of different tests never meet. */
let nextHour = Math.ceil(Date.now() / HOUR_MS) * HOUR_MS + 24 * HOUR_MS;
const hours = (count: number) => {
  const from = new Date(nextHour).toISOString();
  nextHour += count * HOUR_MS;
  return { from, to: new Date(nextHour).toISOString() };
};
const at = (instant: string, plusHours: number) => new Date(Date.parse(instant) + plusHours * HOUR_MS).toISOString();

async function employee(fullName: string, tenantId = company.id) {
  const id = newId();
  await owner.employee.create({ data: { id, tenantId, fullName } });
  return id;
}

async function saveShift(variables: Record<string, unknown>, cookie = founder.cookie) {
  const answer = await run(SHIFT_SAVE, { locationId, ...variables }, cookie);
  expect(answer.errors).toBeUndefined();
  return answer.data!.shiftSave as { shift: { id: string; version: number; startsAt: string; endsAt: string } | null; errors: { code: string; reason: string | null; field: string[] | null }[] };
}

async function saveService(input: Record<string, unknown>, id?: string) {
  const answer = await run(SERVICE_SAVE, {
    id,
    input: { kind: "SERVICE", name: `Service ${newId().slice(-6)}`, unit: "visit", durationMinutes: 60, price: { amount: "10000", currency: "USD" }, ...input },
  });
  expect(answer.errors).toBeUndefined();
  return answer.data!.catalogItemSave as {
    catalogItem: { id: string; requirements: { skill: { id: string; name: string } | null; resourceKind: string | null; quantity: number }[] } | null;
    errors: { code: string; reason: string | null; field: string[] }[];
  };
}

async function skill(name: string) {
  const answer = await run(SKILL_SAVE, { name });
  return (answer.data!.skillSave as { skill: { id: string } }).skill.id;
}

beforeAll(async () => {
  founder = await createLogin(owner, "Sasha Shifts");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
});

describe("shifts", () => {
  it("are saved, listed by period, changed with their version and deleted", async () => {
    const crew = await employee("Paula Plan");
    const { from, to } = hours(8);
    const saved = await saveShift({ employeeId: crew, startsAt: from, endsAt: to });
    expect(saved.errors).toEqual([]);
    expect(saved.shift).toMatchObject({ version: 1, startsAt: from, endsAt: to });

    const listed = await run(SHIFTS, { period: { from: at(from, -1), to: at(to, 1) }, employeeIds: [crew] });
    expect((listed.data!.shifts as { id: string; employee: { id: string }; location: { id: string } }[]).map((shift) => [shift.id, shift.employee.id, shift.location.id])).toEqual([[saved.shift!.id, crew, locationId]]);

    const later = await saveShift({ id: saved.shift!.id, employeeId: crew, startsAt: at(from, 1), endsAt: to, version: 1 });
    expect(later.shift).toMatchObject({ version: 2, startsAt: at(from, 1) });
    const old = await saveShift({ id: saved.shift!.id, employeeId: crew, startsAt: from, endsAt: to, version: 1 });
    expect(old.errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
    expect(old.shift?.version).toBe(2);

    const deleted = await run(SHIFT_DELETE, { id: saved.shift!.id });
    expect(deleted.data!.shiftDelete).toEqual({ deletedId: saved.shift!.id, errors: [] });
    expect((await run(SHIFTS, { period: { from, to }, employeeIds: [crew] })).data!.shifts).toEqual([]);
  });

  it("of one employee never overlap; one may start when the other ends, and other employees are free", async () => {
    const crew = await employee("Otto Overlap");
    const other = await employee("Nina Neighbour");
    const { from, to } = hours(12);
    const first = await saveShift({ employeeId: crew, startsAt: from, endsAt: at(from, 6) });
    expect(first.errors).toEqual([]);
    expect((await saveShift({ employeeId: crew, startsAt: at(from, 5), endsAt: to })).errors).toEqual([{ code: "VALIDATION", reason: "shift_overlap", field: ["startsAt"] }]);
    expect((await saveShift({ employeeId: crew, startsAt: at(from, 6), endsAt: to })).errors).toEqual([]);
    expect((await saveShift({ employeeId: other, startsAt: from, endsAt: to })).errors).toEqual([]);
    // Moving a shift into another one is refused too, and the shift stays as it was.
    const moved = await saveShift({ id: first.shift!.id, employeeId: crew, startsAt: from, endsAt: at(from, 7) });
    expect(moved.errors).toEqual([{ code: "VALIDATION", reason: "shift_overlap", field: ["startsAt"] }]);
    expect(moved.shift?.endsAt).toBe(at(from, 6));
  });

  it("never overlap in the database either, also when a command skips the check", async () => {
    const crew = await employee("Dora Database");
    const { from, to } = hours(4);
    const row = { tenantId: company.id, employeeId: crew, locationId, startsAt: new Date(from), endsAt: new Date(to) };
    await owner.shift.create({ data: { id: newId(), ...row } });
    await expect(owner.shift.create({ data: { id: newId(), ...row, startsAt: new Date(at(from, 1)) } })).rejects.toThrow();
  });

  it("end after their start and last at most 24 hours", async () => {
    const crew = await employee("Edda Ends");
    const { from } = hours(30);
    expect((await saveShift({ employeeId: crew, startsAt: from, endsAt: from })).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["endsAt"] }]);
    expect((await saveShift({ employeeId: crew, startsAt: from, endsAt: at(from, 25) })).errors).toEqual([{ code: "VALIDATION", reason: "too_long", field: ["endsAt"] }]);
    expect((await saveShift({ employeeId: crew, startsAt: from, endsAt: at(from, 24) })).errors).toEqual([]);
  });

  it("are refused for an employee of another company and for one who has left by then", async () => {
    const elsewhere = await createStaffCompany(owner, await createLogin(owner, "Olga Other"));
    const stranger = await employee("Sven Stranger", elsewhere.id);
    const { from, to } = hours(4);
    expect((await saveShift({ employeeId: stranger, startsAt: from, endsAt: to })).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["employeeId"] }]);
    const gone = await employee("Greta Gone");
    await owner.employee.update({ where: { id: gone }, data: { leftOn: new Date(Date.now() - 24 * HOUR_MS) } });
    expect((await saveShift({ employeeId: gone, startsAt: from, endsAt: to })).errors).toEqual([{ code: "GUARD_FAILED", reason: "employee_left", field: ["employeeId"] }]);
  });

  it("are changed only with shift.manage; a specialist sees them", async () => {
    const login = await createLogin(owner, "Spike Specialist");
    const member = await addMember(owner, company.id, login, "specialist");
    const { from, to } = hours(4);
    const refused = await run(SHIFT_SAVE, { employeeId: member.employeeId, locationId, startsAt: from, endsAt: to }, login.cookie);
    expect(refused.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
    await saveShift({ employeeId: member.employeeId, startsAt: from, endsAt: to });
    const own = await run(SHIFTS, { period: { from, to } }, login.cookie);
    expect((own.data!.shifts as { employee: { id: string } }[]).map((shift) => shift.employee.id)).toContain(member.employeeId);
  });

  it("at a location outside the range of a member cannot be moved from there or deleted by them", async () => {
    const main = await owner.location.findUniqueOrThrow({ where: { id: locationId } });
    const south = await owner.location.create({ data: { id: newId(), tenantId: company.id, name: "South", timeZone: main.timeZone, businessHours: { weekly: {}, exceptions: [] } } });
    const hana = await createLogin(owner, "Hana Main");
    await addMember(owner, company.id, hana, "hr", { locationIds: [locationId] });
    // Without a login, so the employee is in every range, as the one who works at both locations.
    const mobile = await employee("Mo Mobile");
    const { from, to } = hours(4);
    const southShift = (await saveShift({ employeeId: mobile, locationId: south.id, startsAt: from, endsAt: to })).shift!;
    const moved = await saveShift({ id: southShift.id, employeeId: mobile, startsAt: from, endsAt: to, version: southShift.version }, hana.cookie);
    expect(moved).toMatchObject({ shift: null, errors: [{ code: "NOT_FOUND" }] });
    expect((await run(SHIFT_DELETE, { id: southShift.id }, hana.cookie)).data!.shiftDelete).toMatchObject({ deletedId: null, errors: [{ code: "NOT_FOUND" }] });
    const kept = (await run(SHIFTS, { period: { from, to }, employeeIds: [mobile] })).data!.shifts as { id: string; location: { id: string } }[];
    expect(kept).toEqual([expect.objectContaining({ id: southShift.id, location: { id: south.id } })]);
    // At the location of the member the same person changes shifts as before.
    const later = hours(4);
    const mainShift = (await saveShift({ employeeId: mobile, startsAt: later.from, endsAt: later.to }, hana.cookie)).shift!;
    expect((await run(SHIFT_DELETE, { id: mainShift.id }, hana.cookie)).data!.shiftDelete).toMatchObject({ deletedId: mainShift.id, errors: [] });
  });
});

describe("skills", () => {
  it("have unique names in a company, without regard to case, and are listed by name", async () => {
    const created = await run(SKILL_SAVE, { name: "  Roofing " });
    const roofing = (created.data!.skillSave as { skill: { id: string; name: string; version: number } }).skill;
    expect(roofing).toMatchObject({ name: "Roofing", version: 1 });
    expect((await run(SKILL_SAVE, { name: "roofing" })).data!.skillSave).toMatchObject({ skill: null, errors: [{ code: "VALIDATION", reason: "taken", field: ["name"] }] });
    expect((await run(SKILL_SAVE, { name: " " })).data!.skillSave).toMatchObject({ errors: [{ code: "VALIDATION", reason: "required", field: ["name"] }] });
    await skill("Electrical");
    const renamed = await run(SKILL_SAVE, { id: roofing.id, name: "Roof repair", version: 1 });
    expect(renamed.data!.skillSave).toMatchObject({ skill: { name: "Roof repair", version: 2 }, errors: [] });
    const names = (await run(SKILLS)).data!.skills as { name: string }[];
    const list = names.map((entry) => entry.name);
    expect(list.indexOf("Electrical")).toBeGreaterThanOrEqual(0);
    expect(list.indexOf("Electrical")).toBeLessThan(list.indexOf("Roof repair"));
  });

  it("saved at once as Gas and gas end as one skill, and the database refuses the second name too", async () => {
    const answers = await Promise.all(["Gas", "gas"].map((name) => run(SKILL_SAVE, { name })));
    const results = answers.map((answer) => answer.data!.skillSave as { skill: { id: string } | null; errors: { reason: string | null }[] });
    expect(results.filter((result) => result.skill !== null)).toHaveLength(1);
    expect(results.flatMap((result) => result.errors)).toEqual([expect.objectContaining({ reason: "taken" })]);
    await expect(owner.skill.create({ data: { id: newId(), tenantId: company.id, name: "GAS" } })).rejects.toMatchObject({ code: "P2002" });
  });

  it("of an employee are replaced by the list, and the employees list shows them", async () => {
    const crew = await employee("Simon Skills");
    const [plumbing, welding, painting] = [await skill("Plumbing"), await skill("Welding"), await skill("Painting")];
    const first = await run(SKILLS_SET, { employeeId: crew, skillIds: [plumbing, welding] });
    expect(first.data!.employeeSkillsSet).toEqual({ employee: { id: crew, skills: [{ name: "Plumbing" }, { name: "Welding" }] }, errors: [] });
    const second = await run(SKILLS_SET, { employeeId: crew, skillIds: [welding, painting, welding] });
    expect(second.data!.employeeSkillsSet).toEqual({ employee: { id: crew, skills: [{ name: "Painting" }, { name: "Welding" }] }, errors: [] });
    const unknown = await run(SKILLS_SET, { employeeId: crew, skillIds: [newId()] });
    expect(unknown.data!.employeeSkillsSet).toMatchObject({ errors: [{ code: "VALIDATION", field: ["skillIds"] }] });

    const listed = (await run(EMPLOYEES)).data!.employees as { nodes: { id: string; skills: { name: string }[] }[] };
    expect(listed.nodes.find((node) => node.id === crew)?.skills).toEqual([{ name: "Painting" }, { name: "Welding" }]);
    expect(listed.nodes.filter((node) => node.id !== crew).every((node) => Array.isArray(node.skills))).toBe(true);
  });
});

describe("the skills a service needs", () => {
  it("are saved with the service, kept by a save without them, and cleared by an empty list", async () => {
    const [tiling, grouting] = [await skill("Tiling"), await skill("Grouting")];
    const saved = await saveService({ requirements: [{ skillId: tiling, quantity: 2 }, { skillId: grouting, quantity: 1 }] });
    expect(saved.errors).toEqual([]);
    expect(saved.catalogItem!.requirements).toEqual([
      { skill: { id: grouting, name: "Grouting" }, resourceKind: null, quantity: 1 },
      { skill: { id: tiling, name: "Tiling" }, resourceKind: null, quantity: 2 },
    ]);
    const id = saved.catalogItem!.id;
    expect((await saveService({ name: "Kept" }, id)).catalogItem!.requirements).toHaveLength(2);
    const listed = (await run(SERVICES)).data!.catalogItems as { nodes: { id: string; requirements: unknown[] }[] };
    expect(listed.nodes.find((node) => node.id === id)?.requirements).toHaveLength(2);
    expect((await saveService({ requirements: [] }, id)).catalogItem!.requirements).toEqual([]);
  });

  it("each name a skill that exists, once, for at least one person; resources come later", async () => {
    const carpentry = await skill("Carpentry");
    const refused = await saveService({
      requirements: [{ skillId: carpentry, quantity: 1 }, { skillId: carpentry, quantity: 1 }, { skillId: carpentry, quantity: 0 }, { resourceKind: "van", quantity: 1 }, { quantity: 1 }],
    });
    expect(refused.catalogItem).toBeNull();
    expect(refused.errors.map(({ reason, field }) => [reason, field.join(".")])).toEqual([
      ["taken", "input.requirements.1.skillId"],
      ["taken", "input.requirements.2.skillId"],
      ["not_positive", "input.requirements.2.quantity"],
      ["invalid", "input.requirements.3.resourceKind"],
      ["required", "input.requirements.4.skillId"],
    ]);
    const unknown = await saveService({ requirements: [{ skillId: newId(), quantity: 1 }] });
    expect(unknown.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "requirements", "0", "skillId"] }]);
  });
});
