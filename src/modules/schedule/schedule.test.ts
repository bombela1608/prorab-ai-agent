import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtc } from "@/platform/time/zones";
import { fireDueTimers } from "@/platform/transitions/timers";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { HOLD_MINUTES } from "./rules";

// MVP-B7, part free times and holds, through the staff endpoint with a session.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

/** The time zone of the companies of test/staff.ts. */
const ZONE = "America/Chicago";
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];

const VISIT = "id version status kind startsAt endsAt holdExpiresAt order { id status } assignees { id fullName } allowedEvents";
const HOLD = `mutation($id: ID, $input: AppointmentInput!, $version: Int) { appointmentHold(id: $id, input: $input, version: $version) { appointment { ${VISIT} } errors { code reason field } } }`;
const CONFIRM = `mutation($id: ID!) { appointmentConfirm(id: $id) { appointment { ${VISIT} } errors { code reason } } }`;
const SLOTS = "query($search: SlotSearch!) { slots(search: $search) { startsAt endsAt employees { id } } }";
const VISITS = `query($period: DateTimeRange!, $employeeIds: [ID!]) { appointments(period: $period, employeeIds: $employeeIds) { nodes { ${VISIT} } totalCount } }`;
const TIME_OFF_SAVE =
  "mutation($employeeId: ID!, $kind: String!, $startsAt: DateTime!, $endsAt: DateTime!) { timeOffSave(employeeId: $employeeId, kind: $kind, startsAt: $startsAt, endsAt: $endsAt) { timeOff { id kind employee { id } approvedBy { id } } errors { code reason field } } }";
const TIME_OFF = "query($period: DateTimeRange!) { timeOff(period: $period) { id kind } }";
const TIME_OFF_DELETE = "mutation($id: ID!) { timeOffDelete(id: $id) { deletedId errors { code } } }";
const ORDER_CREATE = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id status } errors { code reason } } }";
const ORDER_CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { salesOrder { id status appointments { id status } } errors { code reason } } }";
const ORDER = "query($id: ID!) { order(id: $id) { status appointments { id status } } }";
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let serviceId: string;
let customerId: string;
const run = (query: string, variables: Record<string, unknown> = {}, key?: string) => staff(company.slug, founder.cookie, query, variables, key);

/** A local time of a day from today on, as an ISO instant. */
const at = (days: number, time: string) => zonedToUtc(dateInZone(new Date(Date.now() + days * DAY_MS), ZONE), time, ZONE).toISOString();
const plus = (instant: string, minutes: number) => new Date(Date.parse(instant) + minutes * MINUTE_MS).toISOString();

async function employee(fullName: string) {
  const id = newId();
  await owner.employee.create({ data: { id, tenantId: company.id, fullName } });
  return id;
}

const input = (employeeIds: string[], startsAt: string, minutes = 60, extra: Record<string, unknown> = {}) => ({
  kind: "ON_PREMISES",
  startsAt,
  endsAt: plus(startsAt, minutes),
  locationId,
  employeeIds,
  ...extra,
});

async function hold(employeeIds: string[], startsAt: string, minutes = 60, extra: Record<string, unknown> = {}) {
  const answer = await run(HOLD, { input: input(employeeIds, startsAt, minutes, extra) });
  expect(answer.errors).toBeUndefined();
  const payload = answer.data!.appointmentHold as {
    appointment: { id: string; version: number; status: string; holdExpiresAt: string } | null;
    errors: { code: string; reason: string | null }[];
  };
  return { ...payload, errors: payload.errors.map(({ code, reason }) => ({ code, reason })) };
}

beforeAll(async () => {
  founder = await createLogin(owner, "Sabine Schedule");
  company = await createStaffCompany(owner, founder);
  const location = await owner.location.findFirstOrThrow({ where: { tenantId: company.id } });
  locationId = location.id;
  // Open all day every day, so the tests do not depend on the weekday they run on; one day is closed.
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  await owner.location.update({
    where: { id: locationId },
    data: { businessHours: { weekly, exceptions: [{ date: dateInZone(new Date(Date.now() + 9 * DAY_MS), ZONE), name: "Closed", hours: [] }] } },
  });
  serviceId = (await run(SERVICE, { input: { kind: "SERVICE", name: "Drain cleaning", unit: "visit", durationMinutes: 90, price: { amount: "14000", currency: "USD" } } })).data!
    .catalogItemSave.catalogItem.id;
  customerId = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Hanna Hold" } })).data!.customerSave.customer.id;
});

describe("free times", () => {
  it("are the quarter hours from now on when someone is free for the whole duration of the services", async () => {
    const dina = await employee("Dina Free");
    const start = at(2, "10:00");
    await hold([dina], start, 60);
    const answer = await run(SLOTS, { search: { catalogItemIds: [serviceId], employeeId: dina, period: { from: at(2, "08:00"), to: at(2, "12:00") } } });
    const starts = answer.data!.slots.map((slot: { startsAt: string }) => slot.startsAt);
    // 90 minutes: 08:00 to 08:30 still end before 10:00; 10:00 to 11:00 is held.
    expect(starts).toEqual([at(2, "08:00"), at(2, "08:15"), at(2, "08:30"), at(2, "11:00"), at(2, "11:15"), at(2, "11:30"), at(2, "11:45")]);
    expect(answer.data!.slots[0].endsAt).toBe(at(2, "09:30"));
  });

  // MVP-B7, done when 8.
  it("for moving a visit contain its present time", async () => {
    const lee = await employee("Lee Move");
    const held = await hold([lee], at(2, "14:00"), 30);
    const search = (appointmentId: string | null) =>
      run(SLOTS, { search: { catalogItemIds: [], durationMinutes: 30, employeeId: lee, appointmentId, period: { from: at(2, "14:00"), to: at(2, "14:15") } } });
    expect((await search(null)).data!.slots).toEqual([]);
    expect((await search(held.appointment!.id)).data!.slots.map((slot: { startsAt: string }) => slot.startsAt)).toEqual([at(2, "14:00")]);
  });
});

describe("holding a time", () => {
  it("keeps it for 10 minutes and refuses a second hold of the same time", async () => {
    const omar = await employee("Omar Once");
    const first = await hold([omar], at(3, "09:00"));
    expect(first.errors).toEqual([]);
    expect(first.appointment!.status).toBe("HELD");
    expect(Date.parse(first.appointment!.holdExpiresAt) - Date.now()).toBeGreaterThan((HOLD_MINUTES - 1) * MINUTE_MS);
    expect((await hold([omar], at(3, "09:30"))).errors).toEqual([{ code: "CONFLICT", reason: "time_taken" }]);
    expect((await hold([omar], at(3, "10:00"))).errors).toEqual([]);
  });

  // MVP-B7, done when 1.
  it("gives one hold and 99 CONFLICT for 100 requests at the same time", async () => {
    const rush = await employee("Rita Rush");
    const answers = await Promise.all(Array.from({ length: 100 }, () => run(HOLD, { input: input([rush], at(4, "11:00")) })));
    const payloads = answers.map((answer) => answer.data!.appointmentHold as { errors: { code: string; reason: string }[] });
    expect(payloads.filter((payload) => payload.errors.length === 0)).toHaveLength(1);
    expect(payloads.filter((payload) => payload.errors[0]?.code === "CONFLICT" && payload.errors[0]?.reason === "time_taken")).toHaveLength(99);
  });

  it("refuses a start in the past, closed hours, time off and an employee who left", async () => {
    const tom = await employee("Tom Refused");
    expect((await hold([tom], new Date(Date.now() - 30 * MINUTE_MS).toISOString())).errors).toEqual([{ code: "GUARD_FAILED", reason: "time_past" }]);
    expect((await hold([tom], at(9, "10:00"))).errors).toEqual([{ code: "GUARD_FAILED", reason: "outside_hours" }]);
    const away = await run(TIME_OFF_SAVE, { employeeId: tom, kind: "sick", startsAt: at(5, "00:00"), endsAt: at(6, "00:00") });
    expect(away.data!.timeOffSave.errors).toEqual([]);
    expect(away.data!.timeOffSave.timeOff.approvedBy).not.toBeNull();
    expect((await hold([tom], at(5, "10:00"))).errors).toEqual([{ code: "GUARD_FAILED", reason: "time_off" }]);
    await owner.employee.update({ where: { id: tom }, data: { leftOn: new Date(at(1, "12:00")) } });
    expect((await hold([tom], at(7, "10:00"))).errors).toEqual([{ code: "GUARD_FAILED", reason: "employee_left" }]);
  });

  it("moves a hold with its id: the old time is free at once and the 10 minutes start again", async () => {
    const ana = await employee("Ana Again");
    const first = await hold([ana], at(3, "13:00"));
    const moved = await run(HOLD, { id: first.appointment!.id, version: first.appointment!.version, input: input([ana], at(3, "15:00")) });
    expect(moved.data!.appointmentHold.errors).toEqual([]);
    expect(moved.data!.appointmentHold.appointment.id).toBe(first.appointment!.id);
    expect(moved.data!.appointmentHold.appointment.startsAt).toBe(at(3, "15:00"));
    expect((await hold([ana], at(3, "13:00"))).errors).toEqual([]);
  });

  // MVP-B7, done when 3: an expired hold is free at once for a new booking, and its timer cancels it.
  it("is free again when it expires", async () => {
    const eva = await employee("Eva Expired");
    const first = await hold([eva], at(3, "17:00"));
    const past = new Date(Date.now() - MINUTE_MS);
    await owner.appointment.update({ where: { id: first.appointment!.id }, data: { holdExpiresAt: past } });
    expect((await hold([eva], at(3, "17:00"))).errors).toEqual([]);
    await owner.timer.updateMany({ where: { entityId: first.appointment!.id }, data: { fireAt: past } });
    while ((await fireDueTimers(new Date(), { tenantId: company.id })) > 0);
    expect((await owner.appointment.findUniqueOrThrow({ where: { id: first.appointment!.id } })).status).toBe("cancelled");
  });
});

describe("a hold with its order", () => {
  // MVP-B7, done when 6 and 7.
  it("made before the order becomes its visit, and is confirmed with the order", async () => {
    const ben = await employee("Ben Booked");
    const early = await hold([ben], at(6, "10:00"), 90);
    const order = await run(ORDER_CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } });
    const orderId = order.data!.orderCreate.salesOrder.id;
    const attached = await run(HOLD, { id: early.appointment!.id, input: input([ben], at(6, "10:00"), 90, { orderId }) });
    expect(attached.data!.appointmentHold.appointment.order).toEqual({ id: orderId, status: "REQUESTED" });
    expect(await owner.appointment.count({ where: { orderId } })).toBe(1);

    const confirmed = await run(ORDER_CONFIRM, { id: orderId });
    expect(confirmed.data!.orderConfirm.errors).toEqual([]);
    expect(confirmed.data!.orderConfirm.salesOrder.status).toBe("CONFIRMED");
    expect(confirmed.data!.orderConfirm.salesOrder.appointments).toEqual([{ id: early.appointment!.id, status: "SCHEDULED" }]);
  });

  it("confirms an order only with a held visit, and a further visit of a confirmed order on its own", async () => {
    const cora = await employee("Cora Confirm");
    const order = await run(ORDER_CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } });
    const orderId = order.data!.orderCreate.salesOrder.id;
    expect((await run(ORDER_CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([{ code: "GUARD_FAILED", reason: "visit_missing" }]);
    const first = await hold([cora], at(7, "09:00"), 60, { orderId });
    expect((await run(CONFIRM, { id: first.appointment!.id })).data!.appointmentConfirm.errors[0].code).toBe("INVALID_TRANSITION");
    expect((await run(ORDER_CONFIRM, { id: orderId })).data!.orderConfirm.salesOrder.status).toBe("CONFIRMED");

    const second = await hold([cora], at(8, "09:00"), 60, { orderId });
    const confirmed = await run(CONFIRM, { id: second.appointment!.id });
    expect(confirmed.data!.appointmentConfirm.appointment.status).toBe("SCHEDULED");
    expect(confirmed.data!.appointmentConfirm.appointment.holdExpiresAt).toBeNull();
    expect((await run(ORDER, { id: orderId })).data!.order.appointments).toHaveLength(2);
  });
});

describe("visits and time off", () => {
  it("lists the visits of a period and employees, and time off, which can be deleted", async () => {
    const vera = await employee("Vera Visits");
    await hold([vera], at(10, "09:00"));
    const visits = await run(VISITS, { period: { from: at(10, "00:00"), to: at(11, "00:00") }, employeeIds: [vera] });
    expect(visits.data!.appointments.nodes.map((visit: { assignees: { fullName: string }[] }) => visit.assignees[0].fullName)).toEqual(["Vera Visits"]);
    expect(visits.data!.appointments.nodes[0].allowedEvents).toEqual(expect.arrayContaining(["confirmed", "cancelled"]));

    const saved = await run(TIME_OFF_SAVE, { employeeId: vera, kind: "vacation", startsAt: at(12, "00:00"), endsAt: at(13, "00:00") });
    expect((await run(TIME_OFF_SAVE, { employeeId: vera, kind: "holiday", startsAt: at(12, "00:00"), endsAt: at(13, "00:00") })).data!.timeOffSave.errors).toEqual([
      { code: "VALIDATION", reason: "invalid", field: ["kind"] },
    ]);
    const id = saved.data!.timeOffSave.timeOff.id;
    expect((await run(TIME_OFF, { period: { from: at(12, "00:00"), to: at(13, "00:00") } })).data!.timeOff).toEqual([{ id, kind: "vacation" }]);
    expect((await run(TIME_OFF_DELETE, { id })).data!.timeOffDelete.deletedId).toBe(id);
    expect((await run(TIME_OFF, { period: { from: at(12, "00:00"), to: at(13, "00:00") } })).data!.timeOff).toEqual([]);
  });
});
