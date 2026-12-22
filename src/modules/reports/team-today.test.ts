import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { addDays, dayInZone } from "@/platform/time/zones";
import { createdWith } from "../../../test/history";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { teamStatusOf } from "./team-today";

// PILOT-F7.D22: the block Team today. Done when: an employee on time off today shows Away with the last day; an employee
// with 3 visits shows 3, as the visits list counts them; a person without the permission sees no block.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const OPEN_EVERY_DAY = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));

const TEAM = `query($period: DateRange!, $locationId: ID) {
  ownerDashboard(period: $period, locationId: $locationId) { teamToday { employee { id fullName } status awayUntil visits } }
}`;
const VISITS = "query($period: DateTimeRange!, $employeeIds: [ID!], $locationId: ID) { appointments(period: $period, employeeIds: $employeeIds, locationId: $locationId, first: 100) { totalCount } }";

type Row = { employee: { id: string; fullName: string }; status: string; awayUntil: string | null; visits: number };

let boss: TestLogin;
let shop: { id: string; slug: string };
let here: string;
let zone: string;
let today: { date: string; from: Date; to: Date };
const ids: Record<string, string> = {};

const run = (login: TestLogin, query: string, variables: Record<string, unknown> = {}) => staff(shop.slug, login.cookie, query, variables);
const team = async (locationId: string | null = null, login = boss) => {
  const answer = await run(login, TEAM, { period: { from: today.date, to: today.date }, locationId });
  expect(answer.errors).toBeUndefined();
  return answer.data!.ownerDashboard.teamToday as Row[] | null;
};
const rowOf = (rows: Row[] | null, key: string) => rows?.find((row) => row.employee.id === ids[key]);

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  boss = await createLogin(owner, "Tara Team");
  shop = await createStaffCompany(owner, boss);
  const tenantId = shop.id;
  const location = await owner.location.findFirstOrThrow({ where: { tenantId } });
  here = location.id;
  zone = location.timeZone;
  await owner.location.update({ where: { id: here }, data: { businessHours: { weekly: OPEN_EVERY_DAY, exceptions: [] } } });
  today = dayInZone(new Date(), zone);
  const there = newId();
  await owner.location.create({ data: { id: there, tenantId, name: "Annex", timeZone: zone, businessHours: { weekly: OPEN_EVERY_DAY, exceptions: [] } } });

  const employee = async (key: string, fullName: string, leftOn: string | null = null) => {
    ids[key] = newId();
    await owner.employee.create({ data: { id: ids[key], tenantId, fullName, leftOn: leftOn ? new Date(`${leftOn}T00:00:00Z`) : null } });
  };
  await employee("away", "Amy Away");
  await employee("busy", "Bob Busy");
  await employee("left", "Lee Left", addDays(today.date, -7));

  // Amy is away from yesterday to the end of the day after tomorrow: her last day is the day after tomorrow.
  const lastDay = addDays(today.date, 2);
  await owner.timeOff.create({
    data: { id: newId(), tenantId, employeeId: ids.away, kind: "vacation", startsAt: new Date(today.from.getTime() - DAY_MS), endsAt: dayInZone(new Date(`${addDays(lastDay, 1)}T12:00:00Z`), zone).from, decision: "approved" },
  });

  const customerId = newId();
  await owner.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName: "Vera Visit" } });
  const addressId = newId();
  await owner.customerAddress.create({ data: { id: addressId, tenantId, customerId, address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701", country: "US" } } });
  const visit = async (startsAt: Date, locationId: string, status = "scheduled") => {
    const id = newId();
    const endsAt = new Date(startsAt.getTime() + HOUR_MS);
    await createdWith(owner, { tenantId, entityType: "appointment", id, status }, owner.appointment.create({ data: { id, tenantId, addressId, kind: "on_site", status, startsAt, endsAt, locationId } }));
    await owner.$executeRaw`INSERT INTO appointment_assignment (id, tenant_id, appointment_id, employee_id, period) VALUES (${newId()}::uuid, ${tenantId}::uuid, ${id}::uuid, ${ids.busy}::uuid, tstzrange(${startsAt}, ${endsAt}))`;
  };
  // Bob has 3 visits today, one of them at the annex, and one tomorrow, which does not count.
  await visit(new Date(today.from.getTime() + 8 * HOUR_MS), here);
  await visit(new Date(today.from.getTime() + 10 * HOUR_MS), here);
  await visit(new Date(today.from.getTime() + 12 * HOUR_MS), there);
  await visit(new Date(today.to.getTime() + 9 * HOUR_MS), here);
  ids.there = there;
});

describe("the team today of the dashboard", () => {
  it("shows an employee on time off as away, with the last day of the time off", async () => {
    const rows = await team();
    expect(rowOf(rows, "away")).toMatchObject({ status: "AWAY", awayUntil: addDays(today.date, 2), visits: 0 });
  });

  it("counts the visits of today as the visits list of the employee does, for all locations and for one", async () => {
    for (const locationId of [null, here]) {
      const row = rowOf(await team(locationId), "busy");
      const list = await run(boss, VISITS, { period: { from: today.from.toISOString(), to: today.to.toISOString() }, employeeIds: [ids.busy], locationId });
      expect(row, String(locationId)).toMatchObject({ status: "WORKING", awayUntil: null });
      expect(row!.visits).toBe(list.data!.appointments.totalCount);
    }
    expect(rowOf(await team(), "busy")!.visits).toBe(3);
    expect(rowOf(await team(here), "busy")!.visits).toBe(2);
  });

  it("leaves out an employee who left before today, and lists the others by name", async () => {
    const rows = (await team())!;
    expect(rowOf(rows, "left")).toBeUndefined();
    const names = rows.map((row) => row.employee.fullName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("shows everyone not away as off on a day the location is closed", async () => {
    await owner.location.update({ where: { id: here }, data: { businessHours: { weekly: OPEN_EVERY_DAY, exceptions: [{ date: today.date, name: "Closed", hours: [] }] } } });
    try {
      const rows = await team(here);
      expect(rowOf(rows, "busy")!.status).toBe("OFF");
      expect(rowOf(rows, "away")!.status).toBe("AWAY");
    } finally {
      await owner.location.update({ where: { id: here }, data: { businessHours: { weekly: OPEN_EVERY_DAY, exceptions: [] } } });
    }
  });

  it("is null for a person without employee.read", async () => {
    const finance = await createLogin(owner, "Fay Finance");
    await addMember(owner, shop.id, finance, "finance");
    const role = await owner.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: shop.id, key: "finance" } }, include: { permissions: true } });
    expect(role.permissions.some((entry) => entry.permission === "employee.read")).toBe(false);
    expect(await team(null, finance)).toBeNull();
  });

  it("says away before the opening hours", () => {
    expect(teamStatusOf(true, true)).toBe("AWAY");
    expect(teamStatusOf(true, false)).toBe("AWAY");
    expect(teamStatusOf(false, true)).toBe("WORKING");
    expect(teamStatusOf(false, false)).toBe("OFF");
  });
});
