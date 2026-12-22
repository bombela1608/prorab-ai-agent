import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { weekStart } from "@/ui/calendar-layout";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

// PILOT-F8.1: the mock of shifts keeps the rules of PILOT-B6.1 that a person meets on the shifts page.

const ZONE = "America/Los_Angeles";

async function run(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  // The endpoint puts the code of an AppError into extensions; executed directly, it is on the original error.
  const errors = result.errors?.map((error) => ({ message: error.message, code: (error.originalError as { code?: string } | undefined)?.code }));
  return JSON.parse(JSON.stringify({ data: result.data, errors }));
}

interface Shift {
  id: string;
  version: number;
  startsAt: string;
  endsAt: string;
  employee: { id: string; fullName: string };
  location: { id: string };
}

const SHIFTS = "query($period: DateTimeRange!) { shifts(period: $period) { id version startsAt endsAt employee { id fullName } location { id } } }";
const SAVE =
  "mutation($id: ID, $employeeId: ID!, $locationId: ID!, $startsAt: DateTime!, $endsAt: DateTime!, $version: Int) { shiftSave(id: $id, employeeId: $employeeId, locationId: $locationId, startsAt: $startsAt, endsAt: $endsAt, version: $version) { shift { id version startsAt } errors { code reason field } } }";
const DELETE = "mutation($id: ID!) { shiftDelete(id: $id) { deletedId errors { code } } }";

const monday = () => weekStart(dateInZone(new Date(), ZONE));
const at = (day: string, time: string) => zonedToUtcOrThrow(day, time, ZONE).toISOString();
const week = (first: string) => ({ from: at(first, "00:00"), to: at(addDays(first, 7), "00:00") });

async function shiftsOf(first: string, role: RoleName = "Owner"): Promise<Shift[]> {
  return (await run(SHIFTS, { period: week(first) }, role)).data.shifts;
}

const count = (shifts: Shift[]) => Object.fromEntries([...new Set(shifts.map((shift) => shift.employee.fullName))].map((name) => [name, shifts.filter((shift) => shift.employee.fullName === name).length]));

describe("shifts mock", () => {
  beforeEach(() => resetMock());

  it("has a planned week, and a last week where Lee worked too", async () => {
    expect(count(await shiftsOf(monday()))).toEqual({ "Dina Roy": 5, "Ivan Petrov": 3 });
    expect(count(await shiftsOf(addDays(monday(), -7)))).toEqual({ "Dina Roy": 5, "Ivan Petrov": 3, "Lee Chan": 5 });
    expect(count(await shiftsOf(monday(), "HR"))).toEqual({ "Dina Roy": 5, "Ivan Petrov": 3 });
  });

  it("saves, changes and deletes a shift, and refuses an old version", async () => {
    const [dina] = await shiftsOf(monday());
    const sunday = addDays(monday(), 6);
    const input = { employeeId: dina.employee.id, locationId: dina.location.id, startsAt: at(sunday, "10:00"), endsAt: at(sunday, "14:00") };
    const added = (await run(SAVE, input, "HR")).data.shiftSave;
    expect(added.errors).toEqual([]);
    const changed = (await run(SAVE, { ...input, id: added.shift.id, version: 1, startsAt: at(sunday, "09:00") })).data.shiftSave;
    expect(changed.shift.version).toBe(2);
    expect((await run(SAVE, { ...input, id: added.shift.id, version: 1 })).data.shiftSave.errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
    expect((await run(DELETE, { id: added.shift.id })).data.shiftDelete.deletedId).toBe(added.shift.id);
    expect((await run(DELETE, { id: added.shift.id })).data.shiftDelete.errors).toEqual([{ code: "NOT_FOUND" }]);
  });

  it("refuses an overlap, an end before the start, and more than a day", async () => {
    const [dina] = await shiftsOf(monday());
    const input = { employeeId: dina.employee.id, locationId: dina.location.id };
    const errors = async (startsAt: string, endsAt: string) => (await run(SAVE, { ...input, startsAt, endsAt })).data.shiftSave.errors;
    expect(await errors(at(monday(), "15:00"), at(monday(), "18:00"))).toEqual([{ code: "VALIDATION", reason: "shift_overlap", field: ["startsAt"] }]);
    expect(await errors(at(monday(), "18:00"), at(monday(), "17:00"))).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["endsAt"] }]);
    expect(await errors(at(addDays(monday(), 6), "06:00"), at(addDays(monday(), 7), "07:00"))).toEqual([{ code: "VALIDATION", reason: "too_long", field: ["endsAt"] }]);
  });

  it("lets only those who manage shifts change them", async () => {
    const [dina] = await shiftsOf(monday());
    const sunday = addDays(monday(), 6);
    const refused = await run(SAVE, { employeeId: dina.employee.id, locationId: dina.location.id, startsAt: at(sunday, "10:00"), endsAt: at(sunday, "14:00") }, "Operations");
    expect(refused.errors[0].code).toBe("FORBIDDEN");
    expect((await run(DELETE, { id: dina.id }, "Operations")).errors[0].code).toBe("FORBIDDEN");
  });
});
