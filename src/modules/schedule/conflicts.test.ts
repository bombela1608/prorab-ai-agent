import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { mondayOf } from "./availability";

// PILOT-B6: visits that exist never move because of a new shift, time off or skill; Appointment.conflicts marks those
// that no longer fit, with outside_hours, time_off and skill_missing. Through the staff endpoint.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const DAY_MS = 86_400_000;
const MORNING = [{ from: "09:00", to: "12:00" }];

const VISIT = "id startsAt endsAt conflicts";
const ONE = `query($id: ID!) { appointment(id: $id) { ${VISIT} } }`;
const HOLD = `mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason } } }`;
const CONFIRM = "mutation($id: ID!) { appointmentConfirm(id: $id) { errors { code reason } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const SKILL = "mutation($name: String!) { skillSave(name: $name) { skill { id } errors { code } } }";
const SKILLS_SET = "mutation($employeeId: ID!, $skillIds: [ID!]!) { employeeSkillsSet(employeeId: $employeeId, skillIds: $skillIds) { errors { code } } }";
const SHIFT = "mutation($employeeId: ID!, $locationId: ID!, $startsAt: DateTime!, $endsAt: DateTime!) { shiftSave(employeeId: $employeeId, locationId: $locationId, startsAt: $startsAt, endsAt: $endsAt) { errors { code reason } } }";
const TIME_OFF = 'mutation($employeeId: ID!, $startsAt: DateTime!, $endsAt: DateTime!) { timeOffSave(employeeId: $employeeId, kind: "vacation", startsAt: $startsAt, endsAt: $endsAt) { errors { code reason } } }';
const ORDER = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id } errors { code reason } } }";
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let customerId: string;
let pipeFix: string;
let plumber: string;
let monday: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const at = (date: string, time: string) => zonedToUtcOrThrow(date, time, ZONE).toISOString();
/** A date of the week, counted in days after its Monday, for a week counted from 1. */
const dayOf = (week: number, days: number) => new Date(Date.parse(`${monday}T12:00:00Z`) + ((week - 1) * 7 + days) * DAY_MS).toISOString().slice(0, 10);

async function ok(query: string, variables: Record<string, unknown>, field: string) {
  const answer = await run(query, variables);
  expect(answer.errors).toBeUndefined();
  expect(answer.data![field].errors).toEqual([]);
  return answer.data![field];
}

async function employee(name: string, skillIds: string[] = []) {
  const id = newId();
  await owner.employee.create({ data: { id, tenantId: company.id, fullName: name } });
  await ok(SKILLS_SET, { employeeId: id, skillIds }, "employeeSkillsSet");
  return id;
}

/** A visit of 09:00-10:00 on a date, for an order of a pipe fix or without an order. */
async function visit(employeeId: string, date: string, withOrder = false) {
  const orderId = withOrder
    ? (await ok(ORDER, { input: { customerId, locationId, lines: [{ catalogItemId: pipeFix, quantity: "1", fulfilment: "APPOINTMENT" }] } }, "orderCreate")).salesOrder.id
    : null;
  const held = await ok(HOLD, { input: { kind: "ON_PREMISES", startsAt: at(date, "09:00"), endsAt: at(date, "10:00"), locationId, employeeIds: [employeeId], orderId } }, "appointmentHold");
  // A visit of a draft order cannot be confirmed yet; it stays held, which counts as planned all the same.
  if (!withOrder) await ok(CONFIRM, { id: held.appointment.id }, "appointmentConfirm");
  return held.appointment.id as string;
}

const read = async (id: string) => (await run(ONE, { id })).data!.appointment as { startsAt: string; endsAt: string; conflicts: string[] };

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Cora Conflicts");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const weekly = { mon: MORNING, tue: MORNING, wed: MORNING, thu: MORNING, fri: MORNING, sat: [], sun: [] };
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  await owner.location.update({ where: { id: locationId }, data: { timeZone: ZONE, businessHours: { weekly, exceptions: [] } } });
  monday = new Date(Date.parse(`${mondayOf(dateInZone(new Date(), ZONE))}T12:00:00Z`) + 14 * DAY_MS).toISOString().slice(0, 10);
  customerId = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Pia Pipes" } })).data!.customerSave.customer.id;
  plumber = (await ok(SKILL, { name: "Plumber" }, "skillSave")).skill.id;
  pipeFix = (
    await ok(
      SERVICE,
      { input: { kind: "SERVICE", name: "Pipe fix", unit: "visit", durationMinutes: 60, price: { amount: "10000", currency: "USD" }, requirements: [{ skillId: plumber, quantity: 1 }] } },
      "catalogItemSave",
    )
  ).catalogItem.id;
});

describe("conflicts of visits that exist", () => {
  it("are empty while a visit fits", async () => {
    const ana = await employee("Ana", [plumber]);
    expect((await read(await visit(ana, dayOf(1, 0), true))).conflicts).toEqual([]);
  });

  it("mark outside_hours after a shift on another day of the week, and the visit stays", async () => {
    const ben = await employee("Ben");
    const id = await visit(ben, dayOf(1, 1));
    const before = await read(id);
    // A shift on Thursday makes the other days of the week free days for Ben.
    await ok(SHIFT, { employeeId: ben, locationId, startsAt: at(dayOf(1, 3), "13:00"), endsAt: at(dayOf(1, 3), "17:00") }, "shiftSave");
    expect(await read(id)).toEqual({ ...before, conflicts: ["outside_hours"] });
  });

  it("mark time_off after time off over the visit", async () => {
    const cy = await employee("Cy");
    const id = await visit(cy, dayOf(1, 2));
    await ok(TIME_OFF, { employeeId: cy, startsAt: at(dayOf(1, 2), "00:00"), endsAt: at(dayOf(1, 3), "00:00") }, "timeOffSave");
    expect((await read(id)).conflicts).toEqual(["time_off"]);
  });

  it("mark skill_missing after the employee loses a skill that the order needs", async () => {
    const dee = await employee("Dee", [plumber]);
    const id = await visit(dee, dayOf(1, 4), true);
    expect((await read(id)).conflicts).toEqual([]);
    await ok(SKILLS_SET, { employeeId: dee, skillIds: [] }, "employeeSkillsSet");
    expect((await read(id)).conflicts).toEqual(["skill_missing"]);
  });

  it("mark employee_left when the employee leaves before the visit, and not on their last day", async () => {
    const fay = await employee("Fay");
    const id = await visit(fay, dayOf(2, 3));
    await owner.employee.update({ where: { id: fay }, data: { leftOn: new Date(`${dayOf(2, 3)}T00:00:00Z`) } });
    expect((await read(id)).conflicts).toEqual([]);
    await owner.employee.update({ where: { id: fay }, data: { leftOn: new Date(`${dayOf(2, 2)}T00:00:00Z`) } });
    expect((await read(id)).conflicts).toEqual(["employee_left"]);
  });

  it("give several reasons together, and none for a visit that is cancelled", async () => {
    const eve = await employee("Eve", [plumber]);
    const id = await visit(eve, dayOf(2, 0), true);
    await ok(SHIFT, { employeeId: eve, locationId, startsAt: at(dayOf(2, 2), "09:00"), endsAt: at(dayOf(2, 2), "12:00") }, "shiftSave");
    await ok(TIME_OFF, { employeeId: eve, startsAt: at(dayOf(2, 0), "08:00"), endsAt: at(dayOf(2, 0), "11:00") }, "timeOffSave");
    await ok(SKILLS_SET, { employeeId: eve, skillIds: [] }, "employeeSkillsSet");
    expect((await read(id)).conflicts).toEqual(["outside_hours", "time_off", "skill_missing"]);
    await owner.appointment.update({ where: { id }, data: { status: "cancelled" } });
    expect((await read(id)).conflicts).toEqual([]);
  });
});
