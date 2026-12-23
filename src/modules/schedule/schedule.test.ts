import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { fireDueTimers } from "@/platform/transitions/timers";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { isDoubleBooking } from "./commands";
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
/**
 * 100 holds of one time at once wait in turn for the lock of the employee. Over 30 seconds while the whole suite and the
 * e2e server ran beside it, and its requests then went on into the next tests (#340).
 */
const CONCURRENT_TEST_MS = 120_000;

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
const at = (days: number, time: string) => zonedToUtcOrThrow(dateInZone(new Date(Date.now() + days * DAY_MS), ZONE), time, ZONE).toISOString();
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

/**
 * Issue #121, the order of locks: while another transaction holds the row of `lockedSql`, runs `action`, and answers
 * whether the employees were still free to lock once the action waited. A change that takes the row before the
 * employees, as every command of the calendar does, waits without holding them, so it cannot deadlock.
 */
async function employeesFreeWhileWaiting(lock: (tx: { $queryRawUnsafe: typeof owner.$queryRawUnsafe }) => Promise<unknown>, action: () => Promise<unknown>, employeeIds: string[]) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const holder = owner.$transaction(
    async (tx) => {
      await lock(tx);
      locked();
      await released;
    },
    { timeout: 30_000 },
  );
  await isLocked;
  const running = action();
  // Until the action waits for a lock.
  for (let tries = 0; tries < 100; tries++) {
    const [{ waiting }] = await owner.$queryRawUnsafe<{ waiting: number }[]>("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
    if (waiting > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  let free = true;
  try {
    await owner.$transaction(async (tx) => {
      await tx.$queryRawUnsafe("select id from employee where id = any($1::uuid[]) for update nowait", employeeIds);
    });
  } catch {
    free = false;
  }
  release();
  await holder;
  await running;
  return free;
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

  // Issue #121: an employee named twice would conflict with themself; it is a field error instead.
  it("refuse an employee named twice", async () => {
    const tia = await employee("Tia Twice");
    const answer = await run(HOLD, { input: input([tia, tia], at(2, "16:00"), 30) });
    expect(answer.data!.appointmentHold.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "employeeIds"] }]);
  });

  // Code review of #323: the error of the database for a double booking, as the driver of Prisma passes it on, is the
  // one isDoubleBooking knows; a change of its shape would turn time_taken into an error of the server.
  it("know the error of the database for an employee at two visits at once", async () => {
    const ida = await employee("Ida Twice");
    const first = await hold([ida], at(2, "17:00"), 30);
    const second = await hold([ida], at(2, "18:00"), 30);
    let caught: unknown = null;
    try {
      await owner.$executeRawUnsafe(
        "update appointment_assignment set period = (select period from appointment_assignment where appointment_id = $1::uuid) where appointment_id = $2::uuid",
        first.appointment!.id,
        second.appointment!.id,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).not.toBeNull();
    expect(isDoubleBooking(caught)).toBe(true);
    expect(isDoubleBooking(new Error("23P01 appointment_assignment_no_overlap"))).toBe(false);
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
  it("gives one hold and 99 CONFLICT for 100 requests at the same time", { timeout: CONCURRENT_TEST_MS }, async () => {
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

// C-15 of the security review: the ids that a change names are in the person's range too.
describe("a member limited to one location", () => {
  it("cannot hold a visit for an order or after a visit of another location, nor change time off there", async () => {
    const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
    const south = await owner.location.create({ data: { id: newId(), tenantId: company.id, name: "South", timeZone: ZONE, businessHours: { weekly, exceptions: [] } } });
    const otto = await createLogin(owner, "Otto South");
    await addMember(owner, company.id, otto, "operations", { locationIds: [south.id] });
    const hana = await createLogin(owner, "Hana Main");
    await addMember(owner, company.id, hana, "hr", { locationIds: [locationId] });
    const sid = await createLogin(owner, "Sid South");
    const southWorker = (await addMember(owner, company.id, sid, "specialist", { locationIds: [south.id] })).employeeId;
    const asOtto = (query: string, variables: Record<string, unknown>) => staff(company.slug, otto.cookie, query, variables);
    const asHana = (query: string, variables: Record<string, unknown>) => staff(company.slug, hana.cookie, query, variables);
    const fields = (answer: { data?: Record<string, { errors: { code: string; reason: string | null; field: string[] | null }[] }> | null }, name: string) => answer.data![name].errors;

    const mainOrder = (await run(ORDER_CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } })).data!.orderCreate.salesOrder.id;
    const mainVisit = (await hold([await employee("Mia Main")], at(11, "10:00"), 60)).appointment!.id;
    const atSouth = (extra: Record<string, unknown>) => ({ ...input([southWorker], at(10, "10:00"), 60, extra), locationId: south.id });
    expect(fields(await asOtto(HOLD, { input: atSouth({ orderId: mainOrder }) }), "appointmentHold")).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "orderId"] }]);
    expect(fields(await asOtto(HOLD, { input: atSouth({ followUpOfId: mainVisit }) }), "appointmentHold")).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "followUpOfId"] }]);

    const off = { kind: "vacation", startsAt: at(40, "00:00"), endsAt: at(41, "00:00") };
    expect(fields(await asHana(TIME_OFF_SAVE, { employeeId: southWorker, ...off }), "timeOffSave")).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["employeeId"] }]);
    const southOff = (await run(TIME_OFF_SAVE, { employeeId: southWorker, ...off })).data!.timeOffSave.timeOff.id;
    expect((await asHana(TIME_OFF_DELETE, { id: southOff })).data!.timeOffDelete.errors).toEqual([{ code: "NOT_FOUND" }]);
    expect(await owner.timeOff.count({ where: { id: southOff } })).toBe(1);
    // An employee without a member works everywhere, so HR at Main reaches them.
    const fred = await employee("Free Fred");
    expect(fields(await asHana(TIME_OFF_SAVE, { employeeId: fred, ...off }), "timeOffSave")).toEqual([]);
    // Code review of #323: time off outside her range is refused before its row is locked, so she never waits for it.
    const CHANGE = "mutation($id: ID, $employeeId: ID!, $kind: String!, $startsAt: DateTime!, $endsAt: DateTime!) { timeOffSave(id: $id, employeeId: $employeeId, kind: $kind, startsAt: $startsAt, endsAt: $endsAt) { errors { code reason field } } }";
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const holder = owner.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe("select id from time_off where id = $1::uuid for update", southOff);
        locked();
        await released;
      },
      { timeout: 30_000 },
    );
    await isLocked;
    const answer = asHana(CHANGE, { id: southOff, employeeId: fred, ...off });
    const WAIT_MS = 2_000;
    const first = await Promise.race([answer.then(() => "answered"), new Promise((resolve) => setTimeout(() => resolve("waited"), WAIT_MS))]);
    release();
    await holder;
    expect(first).toBe("answered");
    expect(fields(await answer, "timeOffSave")).toEqual([{ code: "NOT_FOUND", reason: null, field: ["id"] }]);

    // Otto books at South, but not an employee who works only at Main: free times never offer them to him.
    const mia = await createLogin(owner, "Mia Mainonly");
    const mainWorker = (await addMember(owner, company.id, mia, "specialist", { locationIds: [locationId] })).employeeId;
    const atSouthWith = (ids: string[]) => ({ ...input(ids, at(15, "10:00"), 60), locationId: south.id });
    expect(fields(await asOtto(HOLD, { input: atSouthWith([mainWorker]) }), "appointmentHold")).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "employeeIds"] }]);
    expect(fields(await asOtto(HOLD, { input: atSouthWith([southWorker]) }), "appointmentHold")).toEqual([]);

    // Issue #121: free times without a location are those of the oldest location in his range, not of Main.
    const search = { catalogItemIds: [], durationMinutes: 30, employeeId: southWorker, period: { from: at(16, "10:00"), to: at(16, "11:00") } };
    expect((await asOtto(SLOTS, { search })).data!.slots).toHaveLength(4);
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

  // Issue #121: a change of time off locks its row first, then both employees at once.
  it("moves time off to another employee, locking the time off before the employees", async () => {
    const [ana, ben] = [await employee("Ana Away"), await employee("Ben Back")];
    const saved = (await run(TIME_OFF_SAVE, { employeeId: ana, kind: "vacation", startsAt: at(30, "00:00"), endsAt: at(31, "00:00") })).data!.timeOffSave.timeOff.id as string;
    const MOVE = "mutation($id: ID, $employeeId: ID!, $kind: String!, $startsAt: DateTime!, $endsAt: DateTime!) { timeOffSave(id: $id, employeeId: $employeeId, kind: $kind, startsAt: $startsAt, endsAt: $endsAt) { errors { code } } }";
    const free = await employeesFreeWhileWaiting(
      (tx) => tx.$queryRawUnsafe("select id from time_off where id = $1::uuid for update", saved),
      () => run(MOVE, { id: saved, employeeId: ben, kind: "vacation", startsAt: at(30, "00:00"), endsAt: at(31, "00:00") }),
      [ana, ben],
    );
    expect(free).toBe(true);
    expect((await owner.timeOff.findUniqueOrThrow({ where: { id: saved } })).employeeId).toBe(ben);
  });
});

const RESCHEDULE = `mutation($id: ID!, $startsAt: DateTime!, $endsAt: DateTime!, $employeeIds: [ID!], $version: Int) { appointmentReschedule(id: $id, startsAt: $startsAt, endsAt: $endsAt, employeeIds: $employeeIds, version: $version) { appointment { ${VISIT} } errors { code reason } } }`;
const REASSIGN = `mutation($id: ID!, $employeeIds: [ID!]!) { appointmentReassign(id: $id, employeeIds: $employeeIds) { appointment { ${VISIT} } errors { code reason } } }`;
const CANCEL = `mutation($id: ID!, $reason: String!) { appointmentCancel(id: $id, reason: $reason) { appointment { ${VISIT} } errors { code reason } } }`;
const ORDER_HISTORY = "query($subject: SubjectInput!) { history(subject: $subject) { nodes { subjectType event to actor { name } } } }";
const DEPART = `mutation($id: ID!, $occurredAt: DateTime!) { appointmentDepart(id: $id, occurredAt: $occurredAt) { appointment { ${VISIT} } errors { code reason } } }`;
const START = `mutation($id: ID!, $occurredAt: DateTime!) { appointmentStart(id: $id, occurredAt: $occurredAt) { appointment { ${VISIT} } errors { code reason details } } }`;
const FINISH = `mutation($id: ID!, $occurredAt: DateTime!, $note: String) { appointmentFinish(id: $id, occurredAt: $occurredAt, note: $note) { appointment { ${VISIT} } errors { code reason } } }`;
const RETURN = `mutation($id: ID!, $occurredAt: DateTime!, $reason: String!) { appointmentReturnNeeded(id: $id, occurredAt: $occurredAt, reason: $reason) { appointment { ${VISIT} } errors { code reason } } }`;
const ABSENT = `mutation($id: ID!, $occurredAt: DateTime!, $reason: String!) { appointmentCustomerAbsent(id: $id, occurredAt: $occurredAt, reason: $reason) { appointment { ${VISIT} } errors { code reason } } }`;
const ORDER_CANCEL = "mutation($id: ID!, $reason: String!) { orderCancel(id: $id, reason: $reason) { salesOrder { status appointments { status } } errors { code reason } } }";
const NEEDS_VISIT = "query { orders(filter: { needsVisit: true }) { nodes { id } } }";

const strip = (errors: { code: string; reason?: string | null }[]) => errors.map(({ code, reason }) => ({ code, reason: reason ?? null }));

/** A confirmed order with one scheduled visit of each employee at its start, one after the other. */
async function scheduled(employeeIds: string[], starts: string[]) {
  const order = await run(ORDER_CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } });
  const orderId = order.data!.orderCreate.salesOrder.id as string;
  const visits: string[] = [];
  for (const [index, start] of starts.entries()) {
    const held = await hold([employeeIds[index % employeeIds.length]], start, 60, { orderId });
    expect(held.errors).toEqual([]);
    visits.push(held.appointment!.id);
    if (index === 0) expect((await run(ORDER_CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([]);
    else await run(CONFIRM, { id: held.appointment!.id });
  }
  return { orderId, visits };
}

// S-42 and S-45 of the security review.
describe("time off and free times of a long period", () => {
  it("show the kind of time off only with shift.manage; the others see absent", async () => {
    const sam = await employee("Sam Sick");
    await run(TIME_OFF_SAVE, { employeeId: sam, kind: "sick", startsAt: at(20, "00:00"), endsAt: at(21, "00:00") });
    const period = { from: at(20, "00:00"), to: at(21, "00:00") };
    const olga = await createLogin(owner, "Olga Operations");
    await addMember(owner, company.id, olga, "operations");
    const hugo = await createLogin(owner, "Hugo Hr");
    await addMember(owner, company.id, hugo, "hr");
    const kinds = async (login: TestLogin) => ((await staff(company.slug, login.cookie, TIME_OFF, { period })).data!.timeOff as { kind: string }[]).map((entry) => entry.kind);
    expect(await kinds(olga)).toEqual(["absent"]);
    expect(await kinds(hugo)).toEqual(["sick"]);
  });

  it("show the kind only of employees in the range of shift.manage of the reader", async () => {
    const sid = await employee("Sid Sickleave");
    await run(TIME_OFF_SAVE, { employeeId: sid, kind: "sick", startsAt: at(22, "00:00"), endsAt: at(23, "00:00") });
    const period = { from: at(22, "00:00"), to: at(23, "00:00") };
    const helen = await createLogin(owner, "Helen Hr");
    await addMember(owner, company.id, helen, "hr");
    // HR reads every schedule, but manages shifts only of its own employee in this test.
    const role = await owner.role.findFirstOrThrow({ where: { tenantId: company.id, key: "hr" } });
    const narrowed = await owner.rolePermission.updateMany({ where: { tenantId: company.id, roleId: role.id, permission: "shift.manage" }, data: { scope: "own" } });
    expect(narrowed.count).toBe(1);
    try {
      const kinds = ((await staff(company.slug, helen.cookie, TIME_OFF, { period })).data!.timeOff as { kind: string }[]).map((entry) => entry.kind);
      expect(kinds).toEqual(["absent"]);
    } finally {
      await owner.rolePermission.updateMany({ where: { tenantId: company.id, roleId: role.id, permission: "shift.manage" }, data: { scope: "all" } });
    }
  });

  it("of free times show only the employees in the range of the reader, as the visits do", async () => {
    await employee("Ola Others");
    const sven = await createLogin(owner, "Sven Specialist");
    const { employeeId } = await addMember(owner, company.id, sven, "specialist");
    const slots = (await staff(company.slug, sven.cookie, SLOTS, { search: { catalogItemIds: [serviceId], period: { from: at(24, "08:00"), to: at(24, "12:00") } } })).data!.slots as {
      employees: { id: string }[];
    }[];
    expect(slots.length).toBeGreaterThan(0);
    expect(new Set(slots.flatMap((slot) => slot.employees.map((person) => person.id)))).toEqual(new Set([employeeId]));
  });

  it("of a follow-up show the earlier visit only if the reader may see it", async () => {
    const otis = await employee("Otis Other");
    const { orderId, visits } = await scheduled([otis], [at(30, "09:00")]);
    const sara = await createLogin(owner, "Sara Specialist");
    const { employeeId } = await addMember(owner, company.id, sara, "specialist");
    const followUp = (await hold([employeeId], at(31, "09:00"), 60, { orderId, followUpOfId: visits[0] })).appointment!.id;
    const query = "query($id: ID!) { appointment(id: $id) { id followUpOf { id } } }";
    expect((await run(query, { id: followUp })).data!.appointment.followUpOf).toEqual({ id: visits[0] });
    // The specialist sees their own visit, but not the earlier one of another employee.
    expect((await staff(company.slug, sara.cookie, query, { id: visits[0] })).data!.appointment).toBeNull();
    expect((await staff(company.slug, sara.cookie, query, { id: followUp })).data!.appointment).toEqual({ id: followUp, followUpOf: null });
  });

  it("of free times leave out an employee after their last day", async () => {
    const lea = await employee("Lea Leaving");
    // Her last day is in 10 days; the search is for day 20.
    await owner.employee.update({ where: { id: lea }, data: { leftOn: new Date(`${at(10, "12:00").slice(0, 10)}T00:00:00Z`) } });
    const slots = (await run(SLOTS, { search: { catalogItemIds: [serviceId], employeeId: lea, period: { from: at(20, "08:00"), to: at(20, "12:00") } } })).data!.slots;
    expect(slots).toEqual([]);
  });

  it("keep the whole last day of an employee in the zone of the location, for free times and booking", async () => {
    const lee = await employee("Lee Lastday");
    await owner.employee.update({ where: { id: lee }, data: { leftOn: new Date(`${at(11, "12:00").slice(0, 10)}T00:00:00Z`) } });
    // 20:00 in Chicago on the last day is 02:00 UTC on the next day; it is still the last day there.
    const evening = (await run(SLOTS, { search: { catalogItemIds: [serviceId], employeeId: lee, period: { from: at(11, "18:00"), to: at(11, "23:00") } } })).data!.slots;
    expect(evening.length).toBeGreaterThan(0);
    expect((await hold([lee], at(11, "20:00"), 60)).errors).toEqual([]);
    expect((await hold([lee], at(12, "10:00"), 60)).errors).toEqual([{ code: "GUARD_FAILED", reason: "employee_left" }]);
    // Issue #121: one rule for both, the whole visit within the last day, as free times count it.
    expect((await hold([lee], at(11, "23:30"), 60)).errors).toEqual([{ code: "GUARD_FAILED", reason: "employee_left" }]);
  });

  it("refuse a period of more than 62 days, because the lists have no pages", async () => {
    const longest = { from: at(1, "00:00"), to: new Date(Date.parse(at(1, "00:00")) + 62 * DAY_MS).toISOString() };
    const longer = { from: longest.from, to: plus(longest.to, 1) };
    expect((await run(TIME_OFF, { period: longest })).errors).toBeUndefined();
    expect((await run(TIME_OFF, { period: longer })).errors?.[0].extensions?.code).toBe("VALIDATION");
    expect((await run(SLOTS, { search: { catalogItemIds: [serviceId], period: longest } })).errors).toBeUndefined();
    expect((await run(SLOTS, { search: { catalogItemIds: [serviceId], period: longer } })).errors?.[0].extensions?.code).toBe("VALIDATION");
  });
});

describe("changing a visit", () => {
  // MVP-B7, done when 4.
  it("refuses a move into time off, and the visit stays where it was", async () => {
    const tina = await employee("Tina Time");
    const { visits } = await scheduled([tina], [at(14, "09:00")]);
    await run(TIME_OFF_SAVE, { employeeId: tina, kind: "vacation", startsAt: at(15, "00:00"), endsAt: at(16, "00:00") });
    const moved = await run(RESCHEDULE, { id: visits[0], startsAt: at(15, "09:00"), endsAt: at(15, "10:00") });
    expect(strip(moved.data!.appointmentReschedule.errors)).toEqual([{ code: "GUARD_FAILED", reason: "time_off" }]);
    const visit = await owner.appointment.findUniqueOrThrow({ where: { id: visits[0] } });
    expect(visit.startsAt.toISOString()).toBe(at(14, "09:00"));
    expect(visit.status).toBe("scheduled");
  });

  it("moves to another time and employee in one step, and gives a visit only to someone free", async () => {
    const [max, nia] = [await employee("Max Move"), await employee("Nia New")];
    const { visits } = await scheduled([max], [at(14, "13:00")]);
    const moved = await run(RESCHEDULE, { id: visits[0], startsAt: at(14, "15:00"), endsAt: at(14, "16:00"), employeeIds: [nia] });
    expect(moved.data!.appointmentReschedule.errors).toEqual([]);
    expect(moved.data!.appointmentReschedule.appointment.assignees.map((person: { fullName: string }) => person.fullName)).toEqual(["Nia New"]);
    expect((await hold([max], at(14, "13:00"))).errors).toEqual([]);

    const busy = await scheduled([max], [at(14, "15:00")]);
    expect(strip((await run(REASSIGN, { id: busy.visits[0], employeeIds: [nia] })).data!.appointmentReassign.errors)).toEqual([{ code: "CONFLICT", reason: "time_taken" }]);
    const free = await employee("Olga Free");
    expect((await run(REASSIGN, { id: busy.visits[0], employeeIds: [free] })).data!.appointmentReassign.appointment.assignees[0].fullName).toBe("Olga Free");
  });

  // PILOT-B4, Done when 8: a visit link stops after the visit is moved.
  it("raises the link_version of a moved visit, so its old link stops, and keeps it when only the people change", async () => {
    const [quinn, rita] = [await employee("Quinn Link"), await employee("Rita Link")];
    const { visits } = await scheduled([quinn], [at(14, "20:00")]);
    const versionOf = async () => (await owner.appointment.findUniqueOrThrow({ where: { id: visits[0] } })).linkVersion;
    const first = await versionOf();
    expect((await run(REASSIGN, { id: visits[0], employeeIds: [rita] })).data!.appointmentReassign.errors).toEqual([]);
    expect(await versionOf()).toBe(first);
    expect((await run(RESCHEDULE, { id: visits[0], startsAt: at(14, "21:00"), endsAt: at(14, "22:00") })).data!.appointmentReschedule.errors).toEqual([]);
    expect(await versionOf()).toBe(first + 1);
  });

  it("cancels with a reason; the time is free and the order needs a new visit", async () => {
    const paul = await employee("Paul Cancel");
    const { orderId, visits } = await scheduled([paul], [at(14, "18:00")]);
    expect(strip((await run(CANCEL, { id: visits[0], reason: " " })).data!.appointmentCancel.errors)).toEqual([{ code: "VALIDATION", reason: "required" }]);
    expect((await run(CANCEL, { id: visits[0], reason: "The customer called." })).data!.appointmentCancel.appointment.status).toBe("CANCELLED");
    expect((await run(ORDER, { id: orderId })).data!.order.status).toBe("CONFIRMED");
    expect((await run(NEEDS_VISIT)).data!.orders.nodes.map((order: { id: string }) => order.id)).toContain(orderId);
    expect((await hold([paul], at(14, "18:00"))).errors).toEqual([]);
  });
});

describe("the steps of a visit", () => {
  // MVP-B7, done when 5.
  it("complete an order with two visits only after both are finished", async () => {
    const [quinn, rosa] = [await employee("Quinn Two"), await employee("Rosa Two")];
    const { orderId, visits } = await scheduled([quinn, rosa], [at(16, "09:00"), at(16, "11:00")]);
    const now = new Date().toISOString();
    expect((await run(START, { id: visits[0], occurredAt: now })).data!.appointmentStart.appointment.order.status).toBe("IN_PROGRESS");
    expect((await run(FINISH, { id: visits[0], occurredAt: now, note: "Pipe cleaned." })).data!.appointmentFinish.errors).toEqual([]);
    expect((await run(ORDER, { id: orderId })).data!.order.status).toBe("IN_PROGRESS");
    await run(START, { id: visits[1], occurredAt: now });
    await run(FINISH, { id: visits[1], occurredAt: now });
    expect((await run(ORDER, { id: orderId })).data!.order.status).toBe("COMPLETED");
    expect(await owner.note.count({ where: { subjectId: orderId, body: "Pipe cleaned." } })).toBe(1);
    const lines = await owner.orderLine.findMany({ where: { orderId } });
    expect(lines.every((line) => line.fulfilledQuantity.equals(line.quantity))).toBe(true);
  });

  it("keep an order in progress after 'return needed' until its follow-up is finished, and refuse cancelling it meanwhile", async () => {
    const sam = await employee("Sam Return");
    const { orderId, visits } = await scheduled([sam], [at(17, "09:00")]);
    const now = new Date().toISOString();
    await run(START, { id: visits[0], occurredAt: now });
    expect(strip((await run(ORDER_CANCEL, { id: orderId, reason: "Too late." })).data!.orderCancel.errors)).toEqual([{ code: "GUARD_FAILED", reason: "visit_running" }]);
    expect((await run(RETURN, { id: visits[0], occurredAt: now, reason: "A part is missing." })).data!.appointmentReturnNeeded.appointment.status).toBe("INCOMPLETE");
    const followUp = await hold([sam], at(18, "09:00"), 60, { orderId, followUpOfId: visits[0] });
    await run(CONFIRM, { id: followUp.appointment!.id });
    await run(START, { id: followUp.appointment!.id, occurredAt: now });
    await run(FINISH, { id: followUp.appointment!.id, occurredAt: now });
    expect((await run(ORDER, { id: orderId })).data!.order.status).toBe("COMPLETED");
  });

  // #254: the history of an order showed neither a move of its visit in the calendar nor the steps of the visit.
  it("show in the history of their order, with a move and who made it", async () => {
    const wes = await employee("Wes History");
    const { orderId, visits } = await scheduled([wes], [at(19, "14:00")]);
    expect((await run(RESCHEDULE, { id: visits[0], startsAt: at(19, "15:00"), endsAt: at(19, "16:00") })).data!.appointmentReschedule.errors).toEqual([]);
    await run(START, { id: visits[0], occurredAt: new Date().toISOString() });
    const nodes = (await run(ORDER_HISTORY, { subject: { type: "SALES_ORDER", id: orderId } })).data!.history.nodes as { subjectType: string; event: string; to: string; actor: { name: string } }[];
    const ofVisit = nodes.filter((node) => node.subjectType === "APPOINTMENT").map((node) => node.event);
    expect(ofVisit).toEqual(expect.arrayContaining(["started", "rescheduled", "confirmed"]));
    expect(nodes.find((node) => node.event === "rescheduled")!.actor.name).toBe("Sabine Schedule");
    // The changes of the order itself stay.
    expect(nodes.filter((node) => node.subjectType === "SALES_ORDER").map((node) => node.event)).toEqual(expect.arrayContaining(["work_started"]));
  });

  // #253: "On my way" was offered for a visit at the location, and refused only when pressed.
  it("offer 'on my way' only where the step is allowed: not for a visit at the location", async () => {
    const vera = await employee("Vera Location");
    const { visits } = await scheduled([vera], [at(19, "11:00")]);
    const visit = (await run(VISITS, { period: { from: at(19, "00:00"), to: at(20, "00:00") }, employeeIds: [vera] })).data!.appointments.nodes[0];
    expect(visit).toMatchObject({ id: visits[0], kind: "ON_PREMISES", status: "SCHEDULED" });
    expect(visit.allowedEvents).toContain("started");
    expect(visit.allowedEvents).not.toContain("departed");
    expect(strip((await run(DEPART, { id: visits[0], occurredAt: new Date().toISOString() })).data!.appointmentDepart.errors)).toEqual([{ code: "GUARD_FAILED", reason: null }]);
  });

  it("take a time of the last 24 hours, and refuse 'customer absent' before the start", async () => {
    const tara = await employee("Tara Times");
    const { visits } = await scheduled([tara], [at(19, "09:00")]);
    expect(strip((await run(START, { id: visits[0], occurredAt: new Date(Date.now() + 10 * MINUTE_MS).toISOString() })).data!.appointmentStart.errors)).toEqual([
      { code: "VALIDATION", reason: "time_future" },
    ]);
    const old = (await run(START, { id: visits[0], occurredAt: new Date(Date.now() - 25 * 60 * MINUTE_MS).toISOString() })).data!.appointmentStart.errors;
    expect(strip(old)).toEqual([{ code: "VALIDATION", reason: "time_too_old" }]);
    // The text names the limit, so the answer gives it (#353).
    expect(old[0].details).toEqual({ hours: 24 });
    expect(strip((await run(ABSENT, { id: visits[0], occurredAt: new Date().toISOString(), reason: "Nobody home." })).data!.appointmentCustomerAbsent.errors)).toEqual([
      { code: "GUARD_FAILED", reason: "too_early" },
    ]);
  });

  it("marked 'customer absent' give the office one task on the order to plan the next step", async () => {
    const nora = await employee("Nora Noshow");
    const { orderId, visits } = await scheduled([nora], [at(21, "09:00")]);
    // The visit began an hour ago: "customer absent" needs a start in the past.
    const began = new Date(Date.now() - 60 * MINUTE_MS);
    await owner.appointment.update({ where: { id: visits[0] }, data: { startsAt: began, endsAt: new Date(began.getTime() + 60 * MINUTE_MS) } });
    const absent = await run(ABSENT, { id: visits[0], occurredAt: new Date().toISOString(), reason: "Nobody home." });
    expect(absent.data!.appointmentCustomerAbsent.errors).toEqual([]);
    const number = (await owner.salesOrder.findUniqueOrThrow({ where: { id: orderId } })).number;
    const tasks = await owner.task.findMany({ where: { tenantId: company.id, subjectType: "sales_order", subjectId: orderId } });
    expect(tasks).toMatchObject([{ title: `Plan the next step for ${number}: the customer was not there`, assigneeMembershipId: null, createdByType: "system", dedupKey: `no_show:${visits[0]}` }]);
  });

  it("are cancelled with their order", async () => {
    const uma = await employee("Uma Order");
    const { orderId } = await scheduled([uma], [at(20, "09:00")]);
    const cancelled = await run(ORDER_CANCEL, { id: orderId, reason: "The customer moved." });
    expect(cancelled.data!.orderCancel.salesOrder).toEqual({ status: "CANCELLED", appointments: [{ status: "CANCELLED" }] });
    expect((await hold([uma], at(20, "09:00"))).errors).toEqual([]);
  });
});

// MVP-I3: removing a member gives their open visits to the one who takes over, where that person is free then; the
// others stay. Open leads move too.
describe("removing a member", () => {
  const REMOVE = "mutation($id: ID!, $reassignToId: ID) { memberRemove(id: $id, reassignToId: $reassignToId) { errors { code reason } } }";

  it("hands over the visits that the other person is free for, and leaves the others", async () => {
    const leaver = await addMember(owner, company.id, await createLogin(owner, "Lea Leaves"), "specialist");
    const taker = await addMember(owner, company.id, await createLogin(owner, "Tom Takes"), "specialist");
    const free = await scheduled([leaver.employeeId], [at(20, "10:00")]);
    const clash = await scheduled([leaver.employeeId], [at(20, "13:00")]);
    // The one who takes over is busy at 13:00.
    await scheduled([taker.employeeId], [at(20, "13:30")]);
    // A lead made through the command, so it has its history; then it belongs to the one who leaves.
    const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId: company.id } });
    const saved = await run("mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } errors { code } } }", { input: { sourceId: source.id, contactName: "Open Lead" } });
    const leadId = saved.data!.leadSave.lead.id as string;
    await owner.lead.update({ where: { id: leadId }, data: { ownerMembershipId: leaver.membershipId } });

    const removed = await run(REMOVE, { id: leaver.membershipId, reassignToId: taker.membershipId });
    expect(removed.data!.memberRemove.errors).toEqual([]);
    const assignees = async (visitId: string) => (await owner.appointmentAssignment.findMany({ where: { appointmentId: visitId } })).map((row) => row.employeeId);
    expect(await assignees(free.visits[0])).toEqual([taker.employeeId]);
    expect(await assignees(clash.visits[0])).toEqual([leaver.employeeId]);
    expect((await owner.lead.findUniqueOrThrow({ where: { id: leadId } })).ownerMembershipId).toBe(taker.membershipId);
    const history = await owner.stateTransition.findMany({ where: { entityId: free.visits[0], event: "reassigned" } });
    expect(history).toHaveLength(1);
  });

  // Issue #121: the visit first, then the employees, as a reschedule of the same visit locks them.
  it("locks the visits before the employees", async () => {
    const leaver = await addMember(owner, company.id, await createLogin(owner, "Lou Leaves"), "specialist");
    const taker = await addMember(owner, company.id, await createLogin(owner, "Tim Takes"), "specialist");
    const visit = (await scheduled([leaver.employeeId], [at(21, "10:00")])).visits[0];
    const free = await employeesFreeWhileWaiting(
      (tx) => tx.$queryRawUnsafe("select id from appointment where id = $1::uuid for update", visit),
      () => run(REMOVE, { id: leaver.membershipId, reassignToId: taker.membershipId }),
      [leaver.employeeId, taker.employeeId],
    );
    expect(free).toBe(true);
    expect((await owner.appointmentAssignment.findMany({ where: { appointmentId: visit } })).map((row) => row.employeeId)).toEqual([taker.employeeId]);
  });
});
