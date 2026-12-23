import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import { nextWeekday } from "./orders";

// Issue #236: the mock keeps the name of the job of an order, finds orders by it, and refuses a long one, as MVP-B6 does.

async function run<Data>(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const PARTS = "query { customers(first: 1) { nodes { id } } locations(first: 1) { nodes { id } } catalogItems(kind: SERVICE, first: 1) { nodes { id } } }";
const CREATE = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id number name } errors { code reason field } } }";
const FIND = "query($search: String) { orders(filter: { search: $search }, first: 50) { nodes { number name } } }";

type Parts = { customers: { nodes: { id: string }[] }; locations: { nodes: { id: string }[] }; catalogItems: { nodes: { id: string }[] } };
type Created = { orderCreate: { salesOrder: { number: string; name: string | null } | null; errors: { code: string; reason: string; field: string[] }[] } };

async function create(name: string | null) {
  const parts = await run<Parts>(PARTS);
  const input = { customerId: parts.customers.nodes[0].id, locationId: parts.locations.nodes[0].id, name, lines: [{ catalogItemId: parts.catalogItems.nodes[0].id, quantity: "1", fulfilment: "APPOINTMENT" }] };
  return (await run<Created>(CREATE, { input })).orderCreate;
}

describe("the name of the job of an order in the mock", () => {
  beforeEach(() => resetMock());

  it("is kept without spaces, and orders are found by it", async () => {
    const created = await create("  Kitchen faucet replacement ");
    expect(created.errors).toEqual([]);
    expect(created.salesOrder!.name).toBe("Kitchen faucet replacement");
    expect((await create("   ")).salesOrder!.name).toBeNull();
    const found = await run<{ orders: { nodes: { number: string; name: string | null }[] } }>(FIND, { search: "faucet REPL" });
    expect(found.orders.nodes).toEqual([{ number: created.salesOrder!.number, name: "Kitchen faucet replacement" }]);
  });

  it("refuses a name of more than 200 characters", async () => {
    const created = await create("x".repeat(201));
    expect(created.salesOrder).toBeNull();
    expect(created.errors).toEqual([{ code: "VALIDATION", reason: "too_long", field: ["input", "name"] }]);
  });
});

// Refs #182: free times follow the reader's range as `readSlots` does on the server after #323.
describe("free times in the mock", () => {
  beforeEach(() => resetMock());

  const SLOTS = "query($search: SlotSearch!) { slots(search: $search) { startsAt employees { fullName } } }";
  const LOCATIONS = "query { locations(first: 10) { nodes { id name } } }";

  async function slots(role: Parameters<typeof mockSession>[1], locationIds: string[] | null, locationId: string | null) {
    const session = { ...mockSession("alpha", role)!, locationIds };
    const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session, idempotencyKey: null };
    const from = Date.now();
    const search = { catalogItemIds: [], locationId, durationMinutes: 60, period: { from: new Date(from).toISOString(), to: new Date(from + 7 * 86_400_000).toISOString() } };
    const result = await execute({ schema: mockStaffSchema, document: parse(SLOTS), variableValues: { search }, contextValue });
    if (result.errors) throw result.errors[0];
    return (result.data as { slots: { startsAt: string; employees: { fullName: string }[] }[] }).slots;
  }

  async function location(name: string) {
    return (await run<{ locations: { nodes: { id: string; name: string }[] } }>(LOCATIONS)).locations.nodes.find((entry) => entry.name === name)!.id;
  }

  it("are none at a location outside the reader's range, and without a location are those of a location in it", async () => {
    const [north, south] = [await location("North"), await location("South")];
    expect(await slots("Operations", [south], north)).toEqual([]);
    expect((await slots("Operations", [south], null)).length).toBeGreaterThan(0);
    expect(await slots("Operations", [north], south)).toEqual([]);
  });

  it("offer a specialist only their own employee", async () => {
    const names = new Set((await slots("Specialist", null, await location("North"))).flatMap((slot) => slot.employees.map((employee) => employee.fullName)));
    expect([...names]).toEqual(["Dina Roy"]);
  });
});

// Code review of #320: a price check of an archived service is refused, as on the server.
describe("a price check in the mock", () => {
  beforeEach(() => resetMock());

  it("refuses an archived service", async () => {
    const parts = await run<Parts>(PARTS);
    const itemId = parts.catalogItems.nodes[0].id;
    await run("mutation($id: ID!) { catalogItemArchive(id: $id) { errors { code } } }", { id: itemId });
    await expect(run("query($input: PricingInput!) { pricing(input: $input) { total { amount } } }", { input: { lines: [{ catalogItemId: itemId, quantity: "1" }] } })).rejects.toThrow(/archived/);
  });
});

// PILOT-F8.5 (#456): free times with the skills that the services need, as readSlots of PILOT-B6.
describe("free times with skills in the mock", () => {
  beforeEach(() => resetMock());

  const SLOTS = "query($search: SlotSearch!) { slots(search: $search) { startsAt employees { fullName } team { fullName } } }";
  type Slots = { slots: { startsAt: string; employees: { fullName: string }[]; team: { fullName: string }[] }[] };

  async function slotsFor(name: string) {
    const { catalogItems } = await run<{ catalogItems: { nodes: { id: string; name: string }[] } }>("{ catalogItems(kind: SERVICE, first: 50) { nodes { id name } } }");
    const item = catalogItems.nodes.find((entry) => entry.name === name)!;
    const from = new Date(Date.now() + 2 * 24 * 3_600_000);
    const period = { from: from.toISOString(), to: new Date(from.getTime() + 2 * 24 * 3_600_000).toISOString() };
    return (await run<Slots>(SLOTS, { search: { catalogItemIds: [item.id], period, durationMinutes: 60 } })).slots;
  }

  it("lists those who can do a service alone", async () => {
    const slots = await slotsFor("Drain cleaning");
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      expect(slot.team).toEqual([]);
      expect(slot.employees.map((person) => person.fullName).every((name) => ["Alex Adams", "Blair Adams", "Blair Baker", "Dina Roy", "Lee Chan"].includes(name))).toBe(true);
    }
  });

  it("offers the team that must come together when no one has every skill", async () => {
    const slots = await slotsFor("AC repair");
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) expect(slot).toEqual({ startsAt: slot.startsAt, employees: [], team: [{ fullName: "Ivan Petrov" }, { fullName: "Lee Chan" }] });
  });
});

// PILOT-F8.5: free times leave room to travel and show it; a hold names the missing skill or the minutes to travel.
describe("travel and skills when a time is held in the mock", () => {
  beforeEach(() => resetMock());

  const ZONE = "America/Los_Angeles";
  const SLOTS = "query($search: SlotSearch!) { slots(search: $search) { startsAt employees { fullName } team { fullName } travelMinutes } }";
  const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason details } } }";
  type Slot = { startsAt: string; employees: { fullName: string }[]; team: { fullName: string }[]; travelMinutes: number | null };
  type Held = { appointmentHold: { appointment: { id: string } | null; errors: { code: string; reason: string; details: unknown }[] } };

  /** The day of the example visits: Dina Roy has a drain cleaning from 10:00 to 12:00, and Lee Chan a hold from 11:00 to 11:30. */
  async function setting() {
    const today = dateInZone(new Date(), ZONE);
    const date = new Date(Date.parse(`${today}T12:00:00Z`) + nextWeekday(today) * 24 * 3_600_000).toISOString().slice(0, 10);
    const at = (time: string) => zonedToUtcOrThrow(date, time, ZONE).toISOString();
    const found = await run<{ catalogItems: { nodes: { id: string; name: string }[] }; employees: { nodes: { id: string; fullName: string }[] }; locations: { nodes: { id: string }[] }; customers: { nodes: { id: string; addresses: { id: string }[] }[] } }>(
      "{ catalogItems(kind: SERVICE, first: 50) { nodes { id name } } employees(first: 100) { nodes { id fullName } } locations(first: 1) { nodes { id } } customers(first: 1) { nodes { id addresses { id } } } }",
    );
    const service = (name: string) => found.catalogItems.nodes.find((entry) => entry.name === name)!.id;
    const person = (name: string) => found.employees.nodes.find((entry) => entry.fullName === name)!.id;
    const location = found.locations.nodes[0].id;
    const address = found.customers.nodes[0].addresses[0].id;
    return { at, service, person, location, address };
  }

  it("offers a time only with room to travel from the visit before, and shows that travel", async () => {
    const { at, service } = await setting();
    const { slots } = await run<{ slots: Slot[] }>(SLOTS, { search: { catalogItemIds: [service("Drain cleaning")], period: { from: at("08:00"), to: at("14:00") }, durationMinutes: 60 } });
    const of = (time: string) => slots.find((slot) => slot.startsAt === at(time));
    // At noon Dina Roy and Blair Adams have no time to come from their visit before; Lee Chan has 30 minutes since 11:30,
    // as much as needed. Alex Adams and Blair Baker have a visit elsewhere at 13:00.
    expect(of("12:00")).toEqual({ startsAt: at("12:00"), employees: [{ fullName: "Lee Chan" }], team: [], travelMinutes: 30 });
    expect(of("12:30")?.employees).toEqual([{ fullName: "Blair Adams" }, { fullName: "Dina Roy" }, { fullName: "Lee Chan" }]);
    expect(of("08:00")?.travelMinutes).toBeNull();
  });

  it("refuses a hold with the missing skills or the minutes to travel", async () => {
    const { at, service, person, location, address } = await setting();
    const hold = async (name: string, from: string, to: string, orderId: string | null = null) =>
      (await run<Held>(HOLD, { input: { orderId, kind: "ON_SITE", startsAt: at(from), endsAt: at(to), addressId: address, locationId: location, employeeIds: [person(name)] } })).appointmentHold;
    expect((await hold("Dina Roy", "12:00", "13:00")).errors).toEqual([{ code: "GUARD_FAILED", reason: "travel_time", details: { neededMinutes: 30, freeMinutes: 0 } }]);
    expect((await hold("Dina Roy", "12:30", "13:30")).errors).toEqual([]);
    const parts = await run<Parts>(PARTS);
    const input = { customerId: parts.customers.nodes[0].id, locationId: location, lines: [{ catalogItemId: service("Drain cleaning"), quantity: "1", fulfilment: "APPOINTMENT" }] };
    const order = (await run<{ orderCreate: { salesOrder: { id: string } } }>(CREATE.replace("salesOrder { id number name }", "salesOrder { id }"), { input })).orderCreate.salesOrder;
    expect((await hold("Ivan Petrov", "08:00", "09:00", order.id)).errors).toEqual([{ code: "GUARD_FAILED", reason: "skill_missing", details: { skills: ["Plumbing"] } }]);
  });
});
