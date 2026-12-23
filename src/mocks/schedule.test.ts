import { execute, parse, subscribe } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { addDays } from "@/ui/calendar-layout";
import { mockSession, mockStaffSchema, resetMock, storeOf } from "./api";
import { nextWeekday } from "./orders";
import type { RoleName } from "./roles";

// MVP-F7: the calendar mock keeps the rules of MVP-B7 that a person meets when moving a visit.

const ZONE = "America/Los_Angeles";

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

interface Visit {
  id: string;
  version: number;
  startsAt: string;
  endsAt: string;
  assignees: { id: string; fullName: string }[];
}

const VISITS =
  "query($period: DateTimeRange!, $ids: [ID!]) { appointments(period: $period, employeeIds: $ids, first: 100) { nodes { id version startsAt endsAt assignees { id fullName } } } }";
const MOVE =
  "mutation($id: ID!, $startsAt: DateTime!, $endsAt: DateTime!, $employeeIds: [ID!]) { appointmentReschedule(id: $id, startsAt: $startsAt, endsAt: $endsAt, employeeIds: $employeeIds) { appointment { startsAt assignees { fullName } } errors { code reason } } }";

async function day() {
  const date = addDays(dateInZone(new Date(), ZONE), nextWeekday(dateInZone(new Date(), ZONE)));
  const period = { from: zonedToUtcOrThrow(date, "00:00", ZONE).toISOString(), to: zonedToUtcOrThrow(addDays(date, 1), "00:00", ZONE).toISOString() };
  const { appointments } = await run<{ appointments: { nodes: Visit[] } }>(VISITS, { period });
  const byName = (name: string) => appointments.nodes.flatMap((visit) => visit.assignees).find((employee) => employee.fullName === name)!.id;
  const at = (time: string) => zonedToUtcOrThrow(date, time, ZONE).toISOString();
  // Blair Adams' camera check at 09:00: its service needs no skill, so any employee may take it. Alex Adams' drain
  // cleaning at 09:00 needs plumbing, which only Dina Roy and Lee Chan have.
  const of = (name: string) => appointments.nodes.find((visit) => visit.startsAt === at("09:00") && visit.assignees.some((employee) => employee.fullName === name))!;
  return { visits: appointments.nodes, byName, at, period, camera: of("Blair Adams"), drains: of("Alex Adams") };
}

describe("schedule mock", () => {
  beforeEach(() => resetMock());

  it("finds the visits of employees, also those of two people", async () => {
    const { byName, period } = await day();
    const { appointments } = await run<{ appointments: { nodes: Visit[] } }>(VISITS, { period, ids: [byName("Alex Cruz")] });
    expect(appointments.nodes.map((visit) => visit.assignees.map((employee) => employee.fullName).join(" + "))).toEqual(["Alex Adams + Alex Cruz"]);
  });

  it("moves a visit to a free time and another employee in one step", async () => {
    const { camera: visit, byName, at } = await day();
    const moved = await run<{ appointmentReschedule: { appointment: { startsAt: string; assignees: { fullName: string }[] }; errors: unknown[] } }>(MOVE, {
      id: visit.id,
      startsAt: at("15:00"),
      endsAt: at("16:30"),
      employeeIds: [byName("Alex Baker")],
    });
    expect(moved.appointmentReschedule.errors).toEqual([]);
    expect(moved.appointmentReschedule.appointment).toEqual({ startsAt: at("15:00"), assignees: [{ fullName: "Alex Baker" }] });
  });

  it("refuses a taken time, time off and closed hours, and the visit stays", async () => {
    const { camera: visit, byName, at } = await day();
    const move = (from: string, to: string, name: string) =>
      run<{ appointmentReschedule: { appointment: { startsAt: string }; errors: { code: string; reason: string }[] } }>(MOVE, {
        id: visit.id,
        startsAt: at(from),
        endsAt: at(to),
        employeeIds: [byName(name)],
      });
    expect((await move("10:30", "12:00", "Alex Baker")).appointmentReschedule.errors).toEqual([{ code: "CONFLICT", reason: "time_taken" }]);
    expect((await move("15:30", "17:00", "Alex Cruz")).appointmentReschedule.errors).toEqual([{ code: "GUARD_FAILED", reason: "time_off" }]);
    expect((await move("17:30", "19:00", "Alex Adams")).appointmentReschedule.errors).toEqual([{ code: "GUARD_FAILED", reason: "outside_hours" }]);
    expect((await move("17:30", "19:00", "Alex Adams")).appointmentReschedule.appointment.startsAt).toBe(at("09:00"));
  });

  it("refuses a move that the employees lack the skills for, or that leaves too little time to travel, and names why (PILOT-F8.5)", async () => {
    const { camera, drains, byName, at } = await day();
    const MOVE_DETAILS = MOVE.replace("errors { code reason }", "errors { code reason details }");
    type Moved = { appointmentReschedule: { appointment: { startsAt: string }; errors: { code: string; reason: string; details: unknown }[] } };
    const move = async (id: string, from: string, to: string, name: string) =>
      (await run<Moved>(MOVE_DETAILS, { id, startsAt: at(from), endsAt: at(to), employeeIds: [byName(name)] })).appointmentReschedule;
    // Drain cleaning needs plumbing, and Alex Baker has none.
    expect((await move(drains.id, "15:00", "16:30", "Alex Baker")).errors).toEqual([{ code: "GUARD_FAILED", reason: "skill_missing", details: { skills: ["Plumbing"] } }]);
    // Alex Baker ends a visit at another address at 14:30: 10 minutes are free and 30 are needed without known positions.
    const late = await move(camera.id, "14:40", "15:40", "Alex Baker");
    expect(late.errors).toEqual([{ code: "GUARD_FAILED", reason: "travel_time", details: { neededMinutes: 30, freeMinutes: 10 } }]);
    expect(late.appointment.startsAt).toBe(at("09:00"));
    expect((await move(camera.id, "15:00", "16:00", "Alex Baker")).errors).toEqual([]);
  });

  it("saves time off over visits, which stay, and refuses unknown kinds and an end before the start", async () => {
    const { visits, byName, at } = await day();
    const SAVE = "mutation($employeeId: ID!, $kind: String!, $startsAt: DateTime!, $endsAt: DateTime!) { timeOffSave(employeeId: $employeeId, kind: $kind, startsAt: $startsAt, endsAt: $endsAt) { timeOff { id kind } errors { code reason } } }";
    const save = (kind: string, from: string, to: string) => run<{ timeOffSave: { timeOff: { id: string; kind: string } | null; errors: { code: string; reason: string }[] } }>(SAVE, { employeeId: byName("Alex Adams"), kind, startsAt: at(from), endsAt: at(to) });
    expect((await save("holiday", "08:00", "18:00")).timeOffSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    expect((await save("sick", "18:00", "08:00")).timeOffSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    const saved = await save("sick", "08:00", "18:00");
    expect(saved.timeOffSave.timeOff?.kind).toBe("sick");
    expect((await day()).visits.length).toBe(visits.length);
    const DELETE = "mutation($id: ID!) { timeOffDelete(id: $id) { deletedId errors { code } } }";
    expect((await run<{ timeOffDelete: { deletedId: string } }>(DELETE, { id: saved.timeOffSave.timeOff!.id })).timeOffDelete.deletedId).toBe(saved.timeOffSave.timeOff!.id);
  });

  it("tells listeners of scheduleChanged about a moved visit", async () => {
    const { camera: visit, byName, at } = await day();
    const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
    const stream = (await subscribe({ schema: mockStaffSchema, document: parse("subscription { scheduleChanged { id startsAt } }"), contextValue })) as AsyncGenerator<{ data?: { scheduleChanged: { id: string; startsAt: string } } }>;
    const next = stream.next();
    await run(MOVE, { id: visit.id, startsAt: at("15:00"), endsAt: at("16:30"), employeeIds: [byName("Alex Adams")] });
    const message = await next;
    expect(message.value?.data?.scheduleChanged).toEqual({ id: visit.id, startsAt: at("15:00") });
    await stream.return(undefined);
  });
});

// #254: the history of an order shows a move of its visit, once, with who made it.
describe("the history of an order in the mock", () => {
  beforeEach(() => resetMock());

  it("shows a move of its visit once, with who made it", async () => {
    const { visits, at } = await day();
    const visit = visits.find((entry) => entry.assignees.some((employee) => employee.fullName === "Casey Baker"))!;
    const { appointments } = await run<{ appointments: { nodes: { id: string; order: { id: string } }[] } }>(
      "query($period: DateTimeRange!) { appointments(period: $period, first: 500) { nodes { id order { id } } } }",
      { period: { from: at("00:00"), to: at("23:59") } },
    );
    const orderId = appointments.nodes.find((entry) => entry.id === visit.id)!.order.id;
    await run(MOVE, { id: visit.id, startsAt: at("10:00"), endsAt: at("11:00") });
    const { history } = await run<{ history: { nodes: { subjectType: string; event: string; actor: { name: string } }[] } }>(
      "query($subject: SubjectInput!) { history(subject: $subject) { nodes { subjectType event actor { name } } } }",
      { subject: { type: "SALES_ORDER", id: orderId } },
    );
    expect(history.nodes).toEqual([{ subjectType: "APPOINTMENT", event: "rescheduled", actor: { name: "Dana Brooks" } }]);
  });
});

// #182: where the mock answered differently from the server (src/modules/schedule), the pages were not tested as they run.
describe("schedule mock, as the server answers", () => {
  beforeEach(() => resetMock());

  const DAY_MS = 86_400_000;
  const weeks = (from: number, to: number) => ({ from: new Date(Date.now() + from * DAY_MS).toISOString(), to: new Date(Date.now() + to * DAY_MS).toISOString() });
  const TIME_OFF = "query($period: DateTimeRange!) { timeOff(period: $period) { kind employee { fullName } } }";
  type Error = { code: string; reason: string | null; field?: string[] | null };

  it("shows a specialist only the visits of their own employee", async () => {
    const period = weeks(-30, 30);
    const all = (await run<{ appointments: { nodes: Visit[] } }>(VISITS, { period })).appointments.nodes;
    const own = (await run<{ appointments: { nodes: Visit[] } }>(VISITS, { period }, "Specialist")).appointments.nodes;
    expect(own.length).toBeGreaterThan(0);
    expect(own.length).toBeLessThan(all.length);
    expect(own.every((visit) => visit.assignees.some((employee) => employee.fullName === "Dina Roy"))).toBe(true);
  });

  it("shows the kind of time off only to a reader with shift.manage, and a specialist only their own", async () => {
    const period = weeks(-1, 30);
    const kinds = async (role: RoleName) => (await run<{ timeOff: { kind: string; employee: { fullName: string } }[] }>(TIME_OFF, { period }, role)).timeOff;
    expect((await kinds("Owner")).map((entry) => entry.kind).sort()).toEqual(["other", "sick", "vacation"]);
    expect((await kinds("Operations")).map((entry) => entry.kind)).toEqual(["absent", "absent", "absent"]);
    expect(await kinds("Specialist")).toEqual([{ kind: "absent", employee: { fullName: "Dina Roy" } }]);
  });

  it("leaves out rejected time off, and refuses a period over 62 days", async () => {
    const period = weeks(-1, 30);
    for (const entry of storeOf(mockSession("alpha", "Owner")!.tenantId).all("TimeOff")) entry.decision = "rejected";
    expect((await run<{ timeOff: unknown[] }>(TIME_OFF, { period })).timeOff).toEqual([]);
    await expect(run(TIME_OFF, { period: weeks(0, 63) })).rejects.toMatchObject({ originalError: { code: "VALIDATION" } });
  });

  it("answers an unknown employee with a field error, after the kind and the times", async () => {
    const SAVE =
      "mutation($employeeId: ID!, $kind: String!, $startsAt: DateTime!, $endsAt: DateTime!) { timeOffSave(employeeId: $employeeId, kind: $kind, startsAt: $startsAt, endsAt: $endsAt) { errors { code reason field } } }";
    const { at } = await day();
    const unknown = "01960000-0000-7000-8000-00000000ffff";
    const save = async (kind: string, from: string, to: string) => (await run<{ timeOffSave: { errors: Error[] } }>(SAVE, { employeeId: unknown, kind, startsAt: at(from), endsAt: at(to) })).timeOffSave.errors;
    expect(await save("sick", "08:00", "18:00")).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["employeeId"] }]);
    expect(await save("holiday", "08:00", "18:00")).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["kind"] }]);
    expect(await save("sick", "18:00", "08:00")).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["endsAt"] }]);
    const { visits } = await day();
    const moved = await run<{ appointmentReschedule: { errors: Error[] } }>(
      "mutation($id: ID!, $startsAt: DateTime!, $endsAt: DateTime!, $employeeIds: [ID!]) { appointmentReschedule(id: $id, startsAt: $startsAt, endsAt: $endsAt, employeeIds: $employeeIds) { errors { code reason field } } }",
      { id: visits[0].id, startsAt: at("15:00"), endsAt: at("16:00"), employeeIds: [unknown] },
    );
    expect(moved.appointmentReschedule.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "employeeIds"] }]);
  });

  it("checks the reason before the status, and refuses one that is too long", async () => {
    const CANCEL = "mutation($id: ID!, $reason: String!) { appointmentCancel(id: $id, reason: $reason) { errors { code reason } } }";
    const cancel = async (id: string, reason: string) => (await run<{ appointmentCancel: { errors: Error[] } }>(CANCEL, { id, reason })).appointmentCancel.errors;
    const { visits } = await day();
    const store = storeOf(mockSession("alpha", "Owner")!.tenantId);
    store.get("Appointment", visits[0].id)!.status = "COMPLETED";
    expect(await cancel(visits[0].id, " ")).toEqual([{ code: "VALIDATION", reason: "required" }]);
    expect(await cancel(visits[1].id, "x".repeat(2001))).toEqual([{ code: "VALIDATION", reason: "too_long" }]);
    const ABSENT = "mutation($id: ID!, $occurredAt: DateTime!, $reason: String!) { appointmentCustomerAbsent(id: $id, occurredAt: $occurredAt, reason: $reason) { errors { code reason } } }";
    const absent = await run<{ appointmentCustomerAbsent: { errors: Error[] } }>(ABSENT, { id: visits[0].id, occurredAt: new Date().toISOString(), reason: "" });
    expect(absent.appointmentCustomerAbsent.errors).toEqual([{ code: "VALIDATION", reason: "required" }]);
  });

  it("completes an order when the follow-up of a visit that needed a return is finished", async () => {
    const store = storeOf(mockSession("alpha", "Owner")!.tenantId);
    const order = store.all("SalesOrder")[0];
    const visit = (fields: Record<string, unknown>) =>
      store.put({ __typename: "Appointment", id: crypto.randomUUID(), version: 1, kind: "ON_PREMISES", order: { __ref: "SalesOrder", id: order.id }, assignees: [], startsAt: new Date(Date.now() - 3_600_000).toISOString(), endsAt: new Date().toISOString(), followUpOf: null, ...fields });
    const returned = visit({ status: "INCOMPLETE" });
    const other = visit({ status: "IN_PROGRESS" });
    const followUp = visit({ status: "IN_PROGRESS", followUpOf: { __ref: "Appointment", id: returned.id } });
    Object.assign(order, { status: "IN_PROGRESS", appointments: [returned, other, followUp].map((entry) => ({ __ref: "Appointment", id: entry.id })) });
    const FINISH = "mutation($id: ID!, $occurredAt: DateTime!) { appointmentFinish(id: $id, occurredAt: $occurredAt) { errors { code } } }";
    const finish = async (id: string) => expect((await run<{ appointmentFinish: { errors: Error[] } }>(FINISH, { id, occurredAt: new Date().toISOString() })).appointmentFinish.errors).toEqual([]);
    await finish(other.id);
    expect(order.status).toBe("IN_PROGRESS");
    await finish(followUp.id);
    expect(order.status).toBe("COMPLETED");
  });
});
