import { execute, parse, subscribe } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { dateInZone, zonedToUtc } from "@/platform/time/zones";
import { addDays } from "@/ui/calendar-layout";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import { nextWeekday } from "./orders";

// MVP-F7: the calendar mock keeps the rules of MVP-B7 that a person meets when moving a visit.

const ZONE = "America/Los_Angeles";

async function run<Data>(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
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
  const period = { from: zonedToUtc(date, "00:00", ZONE).toISOString(), to: zonedToUtc(addDays(date, 1), "00:00", ZONE).toISOString() };
  const { appointments } = await run<{ appointments: { nodes: Visit[] } }>(VISITS, { period });
  const byName = (name: string) => appointments.nodes.flatMap((visit) => visit.assignees).find((employee) => employee.fullName === name)!.id;
  const at = (time: string) => zonedToUtc(date, time, ZONE).toISOString();
  return { visits: appointments.nodes, byName, at, period };
}

describe("schedule mock", () => {
  beforeEach(() => resetMock());

  it("finds the visits of employees, also those of two people", async () => {
    const { byName, period } = await day();
    const { appointments } = await run<{ appointments: { nodes: Visit[] } }>(VISITS, { period, ids: [byName("Alex Cruz")] });
    expect(appointments.nodes.map((visit) => visit.assignees.map((employee) => employee.fullName).join(" + "))).toEqual(["Alex Adams + Alex Cruz"]);
  });

  it("moves a visit to a free time and another employee in one step", async () => {
    const { visits, byName, at } = await day();
    const visit = visits.find((entry) => entry.startsAt === at("09:00"))!;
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
    const { visits, byName, at } = await day();
    const visit = visits.find((entry) => entry.startsAt === at("09:00"))!;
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
    const { visits, byName, at } = await day();
    const visit = visits.find((entry) => entry.startsAt === at("09:00"))!;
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
