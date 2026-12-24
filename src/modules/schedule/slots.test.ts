import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { mondayOf } from "./availability";

// PILOT-B6, free times with shifts and skills (#445), through the staff endpoint. Done when 1 for shifts and skills:
// the free times of 20 prepared days equal the answers made by hand. Travel comes with #447.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const DAY_MS = 86_400_000;
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"] as const;
const MORNING = [{ from: "09:00", to: "12:00" }];

const SLOTS = "query($search: SlotSearch!) { slots(search: $search) { startsAt endsAt employees { fullName } team { fullName } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code reason field } } }";
const SKILL = "mutation($name: String!) { skillSave(name: $name) { skill { id } errors { code } } }";
const SKILLS_SET = "mutation($employeeId: ID!, $skillIds: [ID!]!) { employeeSkillsSet(employeeId: $employeeId, skillIds: $skillIds) { errors { code field } } }";
const SHIFT = "mutation($employeeId: ID!, $locationId: ID!, $startsAt: DateTime!, $endsAt: DateTime!) { shiftSave(employeeId: $employeeId, locationId: $locationId, startsAt: $startsAt, endsAt: $endsAt) { errors { code reason field } } }";
const TIME_OFF = "mutation($employeeId: ID!, $startsAt: DateTime!, $endsAt: DateTime!) { timeOffSave(employeeId: $employeeId, kind: \"vacation\", startsAt: $startsAt, endsAt: $endsAt) { errors { code reason } } }";
const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason details } } }";
const CONFIRM = "mutation($id: ID!) { appointmentConfirm(id: $id) { errors { code reason } } }";
const ORDER = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id } errors { code reason } } }";
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let customerId: string;
const people: Record<string, string> = {};
let pipeFix: string;
let bigJob: string;
/** The Monday of the first prepared week: two weeks ahead, so every time is in the future. */
let firstMonday: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);

/** The date of a weekday in a prepared week, counted from 1. */
const dayOf = (week: number, weekday: (typeof WEEKDAYS)[number] | "sat") =>
  new Date(Date.parse(`${firstMonday}T12:00:00Z`) + ((week - 1) * 7 + [...WEEKDAYS, "sat"].indexOf(weekday)) * DAY_MS).toISOString().slice(0, 10);
const at = (date: string, time: string) => zonedToUtcOrThrow(date, time, ZONE).toISOString();
const local = (instant: string) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(new Date(instant));

async function expectOk(answer: Awaited<ReturnType<typeof run>>, field: string) {
  expect(answer.errors).toBeUndefined();
  expect(answer.data![field].errors).toEqual([]);
  return answer.data![field];
}

/** A visit without an order, held and confirmed, so it takes the time of the employee. */
async function visit(name: string, date: string, from: string, to: string) {
  const held = await expectOk(await run(HOLD, { input: { kind: "ON_PREMISES", startsAt: at(date, from), endsAt: at(date, to), locationId, employeeIds: [people[name]] } }), "appointmentHold");
  await expectOk(await run(CONFIRM, { id: held.appointment.id }), "appointmentConfirm");
}

/**
 * The free times of a day, written as a person would: runs of starts 15 minutes apart with the same people, such as
 * "09:00-11:00 Ana Ben" or "09:00-09:30 team Ana Cy"; runs are separated by " | ".
 */
async function day(serviceId: string, date: string): Promise<string> {
  const period = { from: at(date, "00:00"), to: new Date(Date.parse(at(date, "00:00")) + DAY_MS).toISOString() };
  const answer = await run(SLOTS, { search: { catalogItemIds: [serviceId], locationId, period } });
  expect(answer.errors).toBeUndefined();
  const slots = answer.data!.slots as { startsAt: string; employees: { fullName: string }[]; team: { fullName: string }[] }[];
  const runs: { from: string; to: string; who: string; last: number }[] = [];
  for (const slot of slots) {
    const who = slot.team.length > 0 ? `team ${slot.team.map((person) => person.fullName).join(" ")}` : slot.employees.map((person) => person.fullName).join(" ");
    const time = Date.parse(slot.startsAt);
    const previous = runs.at(-1);
    if (previous && previous.who === who && time - previous.last === 15 * 60_000) Object.assign(previous, { to: local(slot.startsAt), last: time });
    else runs.push({ from: local(slot.startsAt), to: local(slot.startsAt), who, last: time });
  }
  return runs.map((entry) => `${entry.from}-${entry.to} ${entry.who}`).join(" | ");
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Sasha Shifts");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const weekly = { mon: MORNING, tue: MORNING, wed: MORNING, thu: MORNING, fri: MORNING, sat: [], sun: [] };
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  await owner.location.update({ where: { id: locationId }, data: { timeZone: ZONE, businessHours: { weekly, exceptions: [] } } });
  firstMonday = new Date(Date.parse(`${mondayOf(dateInZone(new Date(), ZONE))}T12:00:00Z`) + 14 * DAY_MS).toISOString().slice(0, 10);
  customerId = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Pia Pipes" } })).data!.customerSave.customer.id;

  const plumber = (await expectOk(await run(SKILL, { name: "Plumber" }), "skillSave")).skill.id;
  const electrician = (await expectOk(await run(SKILL, { name: "Electrician" }), "skillSave")).skill.id;
  const skills: Record<string, string[]> = { Ana: [plumber], Ben: [plumber, electrician], Cy: [electrician], Dee: [], Eve: [plumber] };
  for (const [name, skillIds] of Object.entries(skills)) {
    people[name] = newId();
    await owner.employee.create({ data: { id: people[name], tenantId: company.id, fullName: name } });
    await expectOk(await run(SKILLS_SET, { employeeId: people[name], skillIds }), "employeeSkillsSet");
  }
  const service = async (name: string, requirements: { skillId: string; quantity: number }[]) =>
    (await expectOk(await run(SERVICE, { input: { kind: "SERVICE", name, unit: "visit", durationMinutes: 60, price: { amount: "10000", currency: "USD" }, requirements } }), "catalogItemSave"))
      .catalogItem.id as string;
  pipeFix = await service("Pipe fix", [{ skillId: plumber, quantity: 1 }]);
  bigJob = await service("Big job", [
    { skillId: plumber, quantity: 1 },
    { skillId: electrician, quantity: 1 },
  ]);

  const shift = async (name: string, date: string, from: string, to: string) =>
    expectOk(await run(SHIFT, { employeeId: people[name], locationId, startsAt: at(date, from), endsAt: at(date, to) }), "shiftSave");
  const away = async (name: string, from: string, to: string) => expectOk(await run(TIME_OFF, { employeeId: people[name], startsAt: at(from, "00:00"), endsAt: at(to, "00:00") }), "timeOffSave");
  // Week 2: Ana works only Tuesday afternoon and Saturday afternoon, outside the opening hours.
  await shift("Ana", dayOf(2, "tue"), "13:00", "16:00");
  await shift("Ana", dayOf(2, "sat"), "13:00", "15:00");
  // Week 3: Ben is busy on Monday and Tuesday and away from Wednesday on; Ana has a visit on Tuesday.
  await visit("Ben", dayOf(3, "mon"), "09:00", "12:00");
  await visit("Ben", dayOf(3, "tue"), "09:00", "10:00");
  await visit("Ana", dayOf(3, "tue"), "11:00", "12:00");
  await away("Ben", dayOf(3, "wed"), dayOf(4, "mon"));
  // Week 4: Ben is away on Monday and Wednesday; Cy works only on Wednesday morning, so his other days are free days.
  await away("Ben", dayOf(4, "mon"), dayOf(4, "tue"));
  await away("Ben", dayOf(4, "wed"), dayOf(4, "thu"));
  await shift("Cy", dayOf(4, "wed"), "09:00", "10:30");
});

describe("free times with shifts and skills", () => {
  // Done when 1: the 20 working days of four weeks, against the answers made by hand.
  it("equal the answers made by hand on 20 prepared days", async () => {
    const expected: Record<string, [string, string]> = {
      // Week 1, no shifts: the opening hours, and the plumbers alone; Cy and Dee are not plumbers.
      [dayOf(1, "mon")]: ["pipe", "09:00-11:00 Ana Ben Eve"],
      [dayOf(1, "tue")]: ["pipe", "09:00-11:00 Ana Ben Eve"],
      [dayOf(1, "wed")]: ["pipe", "09:00-11:00 Ana Ben Eve"],
      [dayOf(1, "thu")]: ["pipe", "09:00-11:00 Ana Ben Eve"],
      [dayOf(1, "fri")]: ["pipe", "09:00-11:00 Ana Ben Eve"],
      // Week 2: Ana's shift replaces the opening hours; her other days are free days.
      [dayOf(2, "mon")]: ["pipe", "09:00-11:00 Ben Eve"],
      [dayOf(2, "tue")]: ["pipe", "09:00-11:00 Ben Eve | 13:00-15:00 Ana"],
      [dayOf(2, "wed")]: ["pipe", "09:00-11:00 Ben Eve"],
      [dayOf(2, "thu")]: ["pipe", "09:00-11:00 Ben Eve"],
      [dayOf(2, "fri")]: ["pipe", "09:00-11:00 Ben Eve"],
      // Week 3, the big job needs a plumber and an electrician. Ben can do it alone; without him a team comes: the one
      // with the fewest visits that day, then by name.
      [dayOf(3, "mon")]: ["big", "09:00-11:00 team Ana Cy"],
      [dayOf(3, "tue")]: ["big", "09:00-09:45 team Cy Eve | 10:00-11:00 Ben"],
      [dayOf(3, "wed")]: ["big", "09:00-11:00 team Ana Cy"],
      [dayOf(3, "thu")]: ["big", "09:00-11:00 team Ana Cy"],
      [dayOf(3, "fri")]: ["big", "09:00-11:00 team Ana Cy"],
      // Week 4: Cy works only in his shift; on his free days only Ben is an electrician.
      [dayOf(4, "mon")]: ["big", ""],
      [dayOf(4, "tue")]: ["big", "09:00-11:00 Ben"],
      [dayOf(4, "wed")]: ["big", "09:00-09:30 team Ana Cy"],
      [dayOf(4, "thu")]: ["big", "09:00-11:00 Ben"],
      [dayOf(4, "fri")]: ["big", "09:00-11:00 Ben"],
    };
    expect(Object.keys(expected)).toHaveLength(20);
    const found: Record<string, [string, string]> = {};
    for (const [date, [service]] of Object.entries(expected)) found[date] = [service, await day(service === "pipe" ? pipeFix : bigJob, date)];
    expect(found).toEqual(expected);
  });

  it("include a shift on a day that the location is closed", async () => {
    expect(await day(pipeFix, dayOf(2, "sat"))).toBe("13:00-14:00 Ana");
    expect(await day(pipeFix, dayOf(1, "sat"))).toBe("");
  });
});

describe("booking with shifts and skills", () => {
  async function bigJobOrder() {
    const created = await expectOk(await run(ORDER, { input: { customerId, locationId, lines: [{ catalogItemId: bigJob, quantity: "1", fulfilment: "APPOINTMENT" }] } }), "orderCreate");
    return created.salesOrder.id as string;
  }
  const hold = (orderId: string | null, names: string[], date: string, from: string, to: string) =>
    run(HOLD, { input: { kind: "ON_PREMISES", startsAt: at(date, from), endsAt: at(date, to), locationId, employeeIds: names.map((name) => people[name]), orderId } });

  it("refuses employees who together miss a skill, with the names of the missing skills", async () => {
    const orderId = await bigJobOrder();
    const alone = (await hold(orderId, ["Ana"], dayOf(1, "thu"), "10:00", "11:00")).data!.appointmentHold;
    expect(alone.errors).toEqual([{ code: "GUARD_FAILED", reason: "skill_missing", details: { skills: ["Electrician"] } }]);
    const none = (await hold(orderId, ["Dee"], dayOf(1, "thu"), "10:00", "11:00")).data!.appointmentHold;
    expect(none.errors).toEqual([{ code: "GUARD_FAILED", reason: "skill_missing", details: { skills: ["Electrician", "Plumber"] } }]);
    expect((await hold(orderId, ["Eve", "Cy"], dayOf(1, "thu"), "10:00", "11:00")).data!.appointmentHold.errors).toEqual([]);
  });

  it("follows the shifts: a free day of a week with a shift is refused, the shift itself is open", async () => {
    const freeDay = (await hold(null, ["Ana"], dayOf(2, "wed"), "09:00", "10:00")).data!.appointmentHold;
    expect(freeDay.errors).toEqual([{ code: "GUARD_FAILED", reason: "outside_hours", details: null }]);
    expect((await hold(null, ["Ana"], dayOf(2, "tue"), "13:00", "14:00")).data!.appointmentHold.errors).toEqual([]);
  });
});
