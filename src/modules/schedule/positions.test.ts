import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ADDRESS_SAVED } from "@/modules/company/address-saved";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { createFakeGeocoder, type FakeGeocoder } from "@/platform/geocoder/fake";
import { createMissingGeocoder, GeocoderUnavailableError, type GeoAddress, type Geocoder } from "@/platform/geocoder";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { locateSavedAddress } from "./positions";

// PILOT-B6: a saved address gets its position from the worker, after the save. The test gives the address.saved events
// of its own company to the handler, as the worker does, with a fake Geocoder.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const DAY_MS = 86_400_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const EVERY_DAY = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));

const CUSTOMER_SAVE =
  "mutation($id: ID, $input: CustomerInput!, $version: Int) { customerSave(id: $id, input: $input, version: $version) { customer { id version addresses { id } } errors { code reason field } } }";
const LOCATION_SAVE =
  "mutation($id: ID, $input: LocationInput!, $version: Int) { locationSave(id: $id, input: $input, version: $version) { location { id version } errors { code reason field } } }";
const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id status } errors { code reason } } }";

const home = { line1: "233 S Wacker Dr", city: "Chicago", region: "IL", postalCode: "60606", country: "US" };
const HOME_POSITION = { latitude: 41.8789, longitude: -87.6359 };

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let employeeId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const handled = new Set<string>();

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Pia Position");
  company = await createStaffCompany(owner, founder);
  const location = await owner.location.findFirstOrThrow({ where: { tenantId: company.id } });
  locationId = location.id;
  await owner.location.update({ where: { id: locationId }, data: { businessHours: { weekly: EVERY_DAY, exceptions: [] } } });
  employeeId = newId();
  await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: "Gus Geo" } });
});

/** The address.saved events of this company that the test has not handled yet, oldest first. */
async function newEvents(): Promise<DomainEvent[]> {
  const rows = await owner.outboxEvent.findMany({ where: { tenantId: company.id, eventType: ADDRESS_SAVED }, orderBy: { createdAt: "asc" } });
  return rows
    .filter((row) => !handled.has(row.id))
    .map((row) => {
      handled.add(row.id);
      return { id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: row.createdAt, entity: { type: row.entityType, id: row.entityId }, data: {} };
    });
}

/** Every address.saved event of one row, handled or not, as the bus gives it again. */
async function eventsOf(entityId: string): Promise<DomainEvent[]> {
  const rows = await owner.outboxEvent.findMany({ where: { tenantId: company.id, eventType: ADDRESS_SAVED, entityId }, orderBy: { createdAt: "asc" } });
  return rows.map((row) => ({ id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: row.createdAt, entity: { type: row.entityType, id: row.entityId }, data: {} }));
}

/** Gives the new events to the handler with this geocoder. Returns the errors, one per failed event. */
async function deliver(geocoder: Geocoder): Promise<unknown[]> {
  const errors: unknown[] = [];
  for (const event of await newEvents()) await locateSavedAddress(event, async () => geocoder).catch((error: unknown) => errors.push(error));
  return errors;
}

async function positionOf(table: "customer_address" | "location", id: string) {
  const rows = await owner.$queryRawUnsafe<{ longitude: number | null; latitude: number | null }[]>(`select geo[0] as longitude, geo[1] as latitude from ${table} where id = $1::uuid`, id);
  const [row] = rows;
  return row.latitude === null ? null : { latitude: row.latitude, longitude: row.longitude };
}

async function newCustomer(address: GeoAddress) {
  const answer = await run(CUSTOMER_SAVE, { input: { kind: "PERSON", displayName: `Cora ${newId().slice(-6)}`, addresses: [{ label: "Home", address }] } });
  expect(answer.data!.customerSave.errors).toEqual([]);
  const customer = answer.data!.customerSave.customer;
  return { id: customer.id as string, version: customer.version as number, addressId: customer.addresses[0].id as string };
}

const placed = () => {
  const geocoder = createFakeGeocoder();
  geocoder.place(home, HOME_POSITION);
  return geocoder;
};

describe("the position of a saved address", () => {
  it("is looked up by the worker after the save, once", async () => {
    await deliver(placed());
    const customer = await newCustomer(home);
    expect(await positionOf("customer_address", customer.addressId)).toBeNull();
    const geocoder = placed();
    expect(await deliver(geocoder)).toEqual([]);
    expect(await positionOf("customer_address", customer.addressId)).toEqual(HOME_POSITION);
    expect(geocoder.lookups).toEqual(["233 S Wacker Dr, Chicago, IL 60606, US"]);

    // A second delivery of the same event asks nothing.
    const [event] = await eventsOf(customer.addressId);
    await locateSavedAddress(event, async () => geocoder);
    expect(geocoder.lookups).toHaveLength(1);
  });

  it("is forgotten and looked up again when the address changes, and kept when only the label changes", async () => {
    const customer = await newCustomer(home);
    await deliver(placed());
    const relabel = await run(CUSTOMER_SAVE, { id: customer.id, input: { kind: "PERSON", displayName: "Cora Moved", addresses: [{ id: customer.addressId, label: "Old home", address: home }] } });
    expect(relabel.data!.customerSave.errors).toEqual([]);
    expect(await newEvents()).toEqual([]);
    expect(await positionOf("customer_address", customer.addressId)).toEqual(HOME_POSITION);

    const office = { ...home, line1: "100 N Riverside Plz", postalCode: "60606" };
    const move = await run(CUSTOMER_SAVE, { id: customer.id, input: { kind: "PERSON", displayName: "Cora Moved", addresses: [{ id: customer.addressId, label: "Office", address: office }] } });
    expect(move.data!.customerSave.errors).toEqual([]);
    expect(await positionOf("customer_address", customer.addressId)).toBeNull();
    const geocoder = placed();
    geocoder.place(office, { latitude: 41.8846, longitude: -87.6395 });
    await deliver(geocoder);
    expect(await positionOf("customer_address", customer.addressId)).toEqual({ latitude: 41.8846, longitude: -87.6395 });
  });

  it("keeps no position for an address that the service does not know", async () => {
    const customer = await newCustomer({ ...home, line1: "1 Unknown Way" });
    expect(await deliver(placed())).toEqual([]);
    expect(await positionOf("customer_address", customer.addressId)).toBeNull();
  });

  // Prod has no GEOCODER_ADAPTER yet: an import of 500 customers must not make 500 failed events and error reports.
  it("is left out quietly while no geocoder is set up, with nothing to try again", async () => {
    const customer = await newCustomer(home);
    expect(await deliver(createMissingGeocoder())).toEqual([]);
    expect(await positionOf("customer_address", customer.addressId)).toBeNull();
  });

  it("is not written when the address changed during the lookup", async () => {
    const customer = await newCustomer(home);
    const [event] = await newEvents();
    const office = { ...home, line1: "100 N Riverside Plz" };
    const changing: Geocoder = {
      async locate() {
        await run(CUSTOMER_SAVE, { id: customer.id, input: { kind: "PERSON", displayName: "Cora Busy", addresses: [{ id: customer.addressId, address: office }] } });
        return HOME_POSITION;
      },
    };
    await locateSavedAddress(event, async () => changing);
    expect(await positionOf("customer_address", customer.addressId)).toBeNull();
    // The change has its own event, which finds the new position.
    const geocoder = createFakeGeocoder();
    geocoder.place(office, { latitude: 41.8846, longitude: -87.6395 });
    await deliver(geocoder);
    expect(await positionOf("customer_address", customer.addressId)).toEqual({ latitude: 41.8846, longitude: -87.6395 });
  });

  it("of a location is looked up for a new company, and again when its address changes", async () => {
    // The first location was made with the company of this test, and published its event then.
    const geocoder = createFakeGeocoder();
    const first = await owner.location.findUniqueOrThrow({ where: { id: locationId } });
    geocoder.place(first.address as unknown as GeoAddress, { latitude: 47.6062, longitude: -122.3321 });
    const made = await eventsOf(locationId);
    expect(made).toHaveLength(1);
    await locateSavedAddress(made[0], async () => geocoder);
    expect(await positionOf("location", locationId)).toEqual({ latitude: 47.6062, longitude: -122.3321 });

    const saved = await run(LOCATION_SAVE, {
      input: { name: `Branch ${newId().slice(-6)}`, address: home, timeZone: ZONE, businessHours: { weekly: EVERY_DAY, exceptions: [] } },
    });
    expect(saved.data!.locationSave.errors).toEqual([]);
    await deliver(placed());
    expect(await positionOf("location", saved.data!.locationSave.location.id)).toEqual(HOME_POSITION);
  });

  // PILOT-B6, done when 5.
  it("with the service switched off, the address is saved and a visit there is booked; the position follows later", async () => {
    const geocoder: FakeGeocoder = placed();
    geocoder.stop();
    const customer = await newCustomer(home);
    const errors = await deliver(geocoder);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(GeocoderUnavailableError);
    expect(await positionOf("customer_address", customer.addressId)).toBeNull();

    const startsAt = zonedToUtcOrThrow(dateInZone(new Date(Date.now() + 4 * DAY_MS), ZONE), "10:00", ZONE).toISOString();
    const visit = await run(HOLD, {
      input: { kind: "ON_SITE", addressId: customer.addressId, locationId, employeeIds: [employeeId], startsAt, endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString() },
    });
    expect(visit.data!.appointmentHold.errors).toEqual([]);
    expect(visit.data!.appointmentHold.appointment.status).toBe("HELD");

    // The event bus gives the event again; by then the service answers.
    geocoder.recover();
    const [event] = await eventsOf(customer.addressId);
    await locateSavedAddress(event, async () => geocoder);
    expect(await positionOf("customer_address", customer.addressId)).toEqual(HOME_POSITION);
  });
});
