import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ADDRESS_SAVED } from "@/modules/company/address-saved";
import { createDatabase } from "@/platform/db";
import { createFakeGeocoder } from "@/platform/geocoder/fake";
import type { GeoAddress } from "@/platform/geocoder";
import { newId } from "@/platform/ids";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { locateSavedAddress } from "./positions";
import { distanceKm, TRAVEL_SPEED_KMH, TRAVEL_UNKNOWN_MINUTES, travelMinutes } from "./travel";

// PILOT-B6, travel: booking, moving and cancelling through the staff endpoint keep time to travel between the visits of
// one employee on one day, and the calendar marks visits whose travel no longer fits.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const EVERY_DAY = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
const MINUTE_MS = 60_000;

const VISIT = "id version status startsAt endsAt travelMinutesAfter conflicts";
const HOLD = `mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { ${VISIT} } errors { code reason details } } }`;
const RESCHEDULE = `mutation($id: ID!, $startsAt: DateTime!, $endsAt: DateTime!) { appointmentReschedule(id: $id, startsAt: $startsAt, endsAt: $endsAt) { appointment { ${VISIT} } errors { code reason details } } }`;
const CONFIRM = `mutation($id: ID!) { appointmentConfirm(id: $id) { appointment { id status } errors { code reason } } }`;
const CANCEL = `mutation($id: ID!, $reason: String!) { appointmentCancel(id: $id, reason: $reason) { appointment { id status } errors { code reason } } }`;
const ONE = `query($id: ID!) { appointment(id: $id) { ${VISIT} } }`;
const CUSTOMER_SAVE = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id addresses { id } } errors { code } } }";

const LOOP = { latitude: 41.8789, longitude: -87.6359 };
/** About 20 km north of LOOP: 35 minutes of travel. */
const NORTH = { latitude: LOOP.latitude + 20 / 111.195, longitude: LOOP.longitude };
/** About 40 km north of LOOP: 69 minutes of travel. */
const FAR = { latitude: LOOP.latitude + 40 / 111.195, longitude: LOOP.longitude };

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Tara Travel");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  await owner.location.update({ where: { id: locationId }, data: { businessHours: { weekly: EVERY_DAY, exceptions: [] } } });
});

/** A new employee, so each test has its own day plan. */
async function employee() {
  const id = newId();
  await owner.employee.create({ data: { id, tenantId: company.id, fullName: `Eli ${id.slice(-6)}` } });
  return id;
}

/** A customer address, with its position when one is given, as the worker would have saved it. */
async function address(position: { latitude: number; longitude: number } | null, line1 = `${newId().slice(-4)} Main St`) {
  const answer = await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: `Cy ${newId().slice(-6)}`, addresses: [{ address: { line1, city: "Chicago", region: "IL", postalCode: "60606", country: "US" } }] } });
  expect(answer.data!.customerSave.errors).toEqual([]);
  const id = answer.data!.customerSave.customer.addresses[0].id as string;
  if (position) await owner.$executeRaw`update customer_address set geo = point(${position.longitude}, ${position.latitude}) where id = ${id}::uuid`;
  return id;
}

/** A local time on a day some days ahead, in the zone of the location. */
const local = (days: number, time: string) => zonedToUtcOrThrow(addDays(dateInZone(new Date(), ZONE), days), time, ZONE);

async function hold(employeeId: string, addressId: string, startsAt: Date, minutes = 60) {
  const answer = await run(HOLD, { input: { kind: "ON_SITE", addressId, locationId, employeeIds: [employeeId], startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + minutes * MINUTE_MS).toISOString() } });
  return answer.data!.appointmentHold as { appointment: { id: string; travelMinutesAfter: number | null; conflicts: string[] } | null; errors: { code: string; reason: string; details: unknown }[] };
}

async function booked(employeeId: string, addressId: string, startsAt: Date, minutes = 60) {
  const answer = await hold(employeeId, addressId, startsAt, minutes);
  expect(answer.errors).toEqual([]);
  const confirmed = await run(CONFIRM, { id: answer.appointment!.id });
  expect(confirmed.data!.appointmentConfirm.errors).toEqual([]);
  return answer.appointment!.id;
}

/** The end of the period of the visit for its employee. */
async function periodEnd(visitId: string): Promise<Date> {
  const [row] = await owner.$queryRaw<{ upper: Date }[]>`select upper(period) as upper from appointment_assignment where appointment_id = ${visitId}::uuid`;
  return row.upper;
}

const read = async (id: string) => (await run(ONE, { id })).data!.appointment as { travelMinutesAfter: number | null; conflicts: string[]; endsAt: string };

describe("booking with travel", () => {
  it("refuses a start that leaves too little time to travel, with the minutes needed and free", async () => {
    const worker = await employee();
    const loop = await address(LOOP);
    const north = await address(NORTH);
    await booked(worker, loop, local(3, "09:00"));
    const tooSoon = await hold(worker, north, local(3, "10:20"));
    expect(tooSoon.errors).toEqual([{ code: "GUARD_FAILED", reason: "travel_time", details: { neededMinutes: 35, freeMinutes: 20 } }]);
    // And the other way round: a visit before one that is booked.
    const before = await hold(worker, north, local(3, "07:50"));
    expect(before.errors).toEqual([{ code: "GUARD_FAILED", reason: "travel_time", details: { neededMinutes: 35, freeMinutes: 10 } }]);
    expect((await hold(worker, north, local(3, "10:35"))).errors).toEqual([]);
  });

  it("needs no travel at the same address, and counts 30 minutes for an address without a position", async () => {
    const worker = await employee();
    const loop = await address(LOOP);
    const unknown = await address(null);
    await booked(worker, loop, local(4, "09:00"));
    expect((await hold(worker, loop, local(4, "10:00"))).errors).toEqual([]);
    expect((await hold(worker, unknown, local(4, "11:20"))).errors).toEqual([{ code: "GUARD_FAILED", reason: "travel_time", details: { neededMinutes: TRAVEL_UNKNOWN_MINUTES, freeMinutes: 20 } }]);
  });

  it("counts no way to the first visit of a day and from the last one", async () => {
    const worker = await employee();
    await booked(worker, await address(LOOP), local(5, "23:00"));
    // The next day starts right after midnight, 20 km away.
    expect((await hold(worker, await address(NORTH), local(6, "00:00"))).errors).toEqual([]);
  });

  it("keeps the travel after a visit in its period, and shows it on the visit", async () => {
    const worker = await employee();
    const first = await booked(worker, await address(LOOP), local(7, "09:00"));
    expect(await periodEnd(first)).toEqual(local(7, "10:00"));
    await booked(worker, await address(NORTH), local(7, "11:00"));
    expect(await periodEnd(first)).toEqual(local(7, "10:35"));
    expect(await read(first)).toMatchObject({ travelMinutesAfter: 35, conflicts: [] });
  });

  it("calculates the period before again when a visit is cancelled or moved", async () => {
    const worker = await employee();
    const loop = await address(LOOP);
    const first = await booked(worker, loop, local(8, "09:00"));
    const middle = await booked(worker, loop, local(8, "10:00"));
    await booked(worker, await address(FAR), local(8, "13:00"));
    // At the same address the first visit needs no travel.
    expect(await periodEnd(first)).toEqual(local(8, "10:00"));
    const cancelled = await run(CANCEL, { id: middle, reason: "The customer called" });
    expect(cancelled.data!.appointmentCancel.errors).toEqual([]);
    expect(await periodEnd(first)).toEqual(new Date(local(8, "10:00").getTime() + travelMinutes({ key: "a", position: LOOP }, { key: "b", position: FAR })! * MINUTE_MS));
    expect(await read(first)).toMatchObject({ travelMinutesAfter: 69 });
  });

  it("refuses a move that leaves too little time to travel, and leaves the visit where it was", async () => {
    const worker = await employee();
    await booked(worker, await address(LOOP), local(9, "09:00"));
    const later = await booked(worker, await address(NORTH), local(9, "12:00"));
    const moved = await run(RESCHEDULE, { id: later, startsAt: local(9, "10:10").toISOString(), endsAt: local(9, "11:10").toISOString() });
    expect(moved.data!.appointmentReschedule.errors).toEqual([{ code: "GUARD_FAILED", reason: "travel_time", details: { neededMinutes: 35, freeMinutes: 10 } }]);
    expect(new Date((await read(later)).endsAt)).toEqual(local(9, "13:00"));
    const fine = await run(RESCHEDULE, { id: later, startsAt: local(9, "10:40").toISOString(), endsAt: local(9, "11:40").toISOString() });
    expect(fine.data!.appointmentReschedule.errors).toEqual([]);
  });

  // PILOT-B6, done when 4.
  it("keeps a visit whose position is found later and needs more time, and marks both visits", async () => {
    const worker = await employee();
    const fresh = await address(null, "77 Lake Shore Dr");
    const north = await address(NORTH);
    // Unknown: 30 minutes, and 40 are free.
    const first = await booked(worker, fresh, local(10, "09:00"));
    const second = await booked(worker, north, local(10, "10:40"));
    expect(await read(first)).toMatchObject({ travelMinutesAfter: TRAVEL_UNKNOWN_MINUTES, conflicts: [] });

    // The worker finds the address 40 km south of the next one: 69 minutes.
    const south = { latitude: NORTH.latitude - 40 / 111.195, longitude: NORTH.longitude };
    expect(Math.ceil((distanceKm(south, NORTH) / TRAVEL_SPEED_KMH) * 60)).toBe(69);
    const geocoder = createFakeGeocoder();
    const row = await owner.customerAddress.findUniqueOrThrow({ where: { id: fresh } });
    geocoder.place(row.address as unknown as GeoAddress, south);
    const events = await owner.outboxEvent.findMany({ where: { tenantId: company.id, eventType: ADDRESS_SAVED, entityId: fresh } });
    for (const event of events) {
      await locateSavedAddress({ id: event.id, type: event.eventType, tenantId: event.tenantId, occurredAt: event.createdAt, entity: { type: event.entityType, id: event.entityId }, data: {} }, async () => geocoder);
    }

    expect(await read(first)).toMatchObject({ travelMinutesAfter: 69, conflicts: ["travel_time"], endsAt: local(10, "10:00").toISOString() });
    expect(await read(second)).toMatchObject({ conflicts: ["travel_time"] });
    // The period ends when the next visit starts, so the database still holds both.
    expect(await periodEnd(first)).toEqual(local(10, "10:40"));
  });

  // PILOT-B6, done when 2.
  it("never leaves two visits closer than their travel, with 100 bookings at the same time", async () => {
    const workers = [await employee(), await employee(), await employee()];
    const places = [LOOP, NORTH, FAR, { latitude: LOOP.latitude, longitude: LOOP.longitude + 0.2 }];
    const addresses = await Promise.all(places.map((place) => address(place)));
    const startOfDay = local(11, "06:00").getTime();
    // Seeded, so a failure can be repeated.
    let seed = 7;
    const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    const attempts = Array.from({ length: 100 }, () => ({
      worker: workers[Math.floor(random() * workers.length)],
      address: addresses[Math.floor(random() * addresses.length)],
      startsAt: new Date(startOfDay + Math.floor(random() * 48) * 15 * MINUTE_MS),
    }));
    const answers = await Promise.all(attempts.map((attempt) => hold(attempt.worker, attempt.address, attempt.startsAt, 45)));
    expect(answers.filter((answer) => answer.errors.length === 0).length).toBeGreaterThan(5);
    for (const answer of answers) for (const error of answer.errors) expect(["travel_time", "time_taken"]).toContain(error.reason);

    const position = new Map(addresses.map((id, index) => [id, places[index]]));
    for (const worker of workers) {
      const visits = await owner.appointment.findMany({
        where: { tenantId: company.id, assignments: { some: { employeeId: worker, isBlocking: true } } },
        orderBy: { startsAt: "asc" },
      });
      for (const [index, visit] of visits.slice(1).entries()) {
        const before = visits[index];
        const needed = travelMinutes({ key: before.addressId, position: position.get(before.addressId!)! }, { key: visit.addressId, position: position.get(visit.addressId!)! })!;
        expect(visit.startsAt.getTime() - before.endsAt.getTime()).toBeGreaterThanOrEqual(needed * MINUTE_MS);
      }
    }
  });
});

const SLOTS = "query($search: SlotSearch!) { slots(search: $search) { startsAt travelMinutes employees { id } } }";

/** Free starts of one employee for an hour at an address, from 07:00 to 12:00 on a day, as local times with travel. */
async function freeAt(employeeId: string, addressId: string, days: number) {
  const answer = await run(SLOTS, { search: { catalogItemIds: [], locationId, addressId, employeeId, durationMinutes: 60, period: { from: local(days, "07:00").toISOString(), to: local(days, "12:00").toISOString() } } });
  expect(answer.errors).toBeUndefined();
  const time = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  return (answer.data!.slots as { startsAt: string; travelMinutes: number | null }[]).map((slot) => `${time.format(new Date(slot.startsAt))}${slot.travelMinutes === null ? "" : ` +${slot.travelMinutes}`}`);
}

describe("free times with travel (#707)", () => {
  it("leave out the starts that the hold refuses with travel_time, and show the travel from the visit before", async () => {
    const worker = await employee();
    const north = await address(NORTH);
    await booked(worker, await address(LOOP), local(8, "09:00"));
    // 35 minutes from LOOP: after the visit from 10:45; before it, an hour that ends 35 minutes before 09:00.
    expect(await freeAt(worker, north, 8)).toEqual(["07:00", "07:15", "10:45 +35", "11:00 +35", "11:15 +35", "11:30 +35", "11:45 +35"]);
    // The hold agrees with the first start left out on each side, and with the first one offered.
    expect((await hold(worker, north, local(8, "10:30"))).errors).toMatchObject([{ reason: "travel_time" }]);
    expect((await hold(worker, north, local(8, "07:30"))).errors).toMatchObject([{ reason: "travel_time" }]);
    expect((await hold(worker, north, local(8, "10:45"))).errors).toEqual([]);
  });

  it("need no travel at the address of the visit before, and keep the location as the place without an address", async () => {
    const worker = await employee();
    const loop = await address(LOOP);
    await booked(worker, loop, local(9, "09:00"));
    expect((await freeAt(worker, loop, 9)).slice(0, 5)).toEqual(["07:00", "07:15", "07:30", "07:45", "08:00"]);
    expect(await freeAt(worker, loop, 9)).toContain("10:00");
    // Without an address the search is at the location, which has no position here: 30 minutes, as for the hold.
    const answer = await run(SLOTS, { search: { catalogItemIds: [], locationId, employeeId: worker, durationMinutes: 60, period: { from: local(9, "10:00").toISOString(), to: local(9, "11:00").toISOString() } } });
    expect((answer.data!.slots as { startsAt: string; travelMinutes: number }[]).map((slot) => [slot.startsAt, slot.travelMinutes])).toEqual([[local(9, "10:30").toISOString(), TRAVEL_UNKNOWN_MINUTES], [local(9, "10:45").toISOString(), TRAVEL_UNKNOWN_MINUTES]]);
  });
});
