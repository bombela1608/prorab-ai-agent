import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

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

// PILOT-F8.6 (#457): the mock keeps the rule for late cancelling and charges the fee as PILOT-B6 does (#451).
describe("a late cancellation in the mock", () => {
  beforeEach(() => resetMock());

  const SET = "mutation($value: JSON!) { tenantSettingSet(key: \"orders.cancellation\", value: $value) { errors { code } } }";
  const CANCEL = "mutation($id: ID!, $chargeFee: Boolean) { orderCustomerCancel(id: $id, chargeFee: $chargeFee) { salesOrder { status } errors { code reason field } } }";
  const FEES = "{ invoices(first: 200) { nodes { kind status total { amount } lines { description } } } }";
  type Cancelled = { orderCustomerCancel: { salesOrder: { status: string }; errors: { code: string; reason: string | null; field: string[] | null }[] } };
  type Fees = { invoices: { nodes: { kind: string; status: string; total: { amount: string }; lines: { description: string }[] }[] } };

  /** Confirmed orders with a visit still to come, the next one first. */
  async function coming() {
    const { orders } = await run<{ orders: { nodes: { id: string; number: string; status: string; appointments: { status: string; startsAt: string }[] }[] } }>(
      "{ orders(first: 200) { nodes { id number status appointments { status startsAt } } } }",
    );
    return orders.nodes.filter((order) => order.status === "CONFIRMED" && order.appointments.some((visit) => visit.status === "SCHEDULED" && Date.parse(visit.startsAt) > Date.now()));
  }
  const setRule = async (value: unknown) => expect((await run<{ tenantSettingSet: { errors: unknown[] } }>(SET, { value })).tenantSettingSet.errors).toEqual([]);
  const cancel = async (id: string, chargeFee?: boolean) => (await run<Cancelled>(CANCEL, { id, chargeFee })).orderCustomerCancel;
  const fees = async () => (await run<Fees>(FEES)).invoices.nodes.filter((invoice) => invoice.kind === "STANDALONE");

  it("drafts an invoice of the fee with chargeFee on a late cancellation", async () => {
    await setRule({ freeHours: 720, late: "fee", fee: 5000 });
    const [order] = await coming();
    expect(await cancel(order.id, true)).toEqual({ salesOrder: { status: "CANCELLED" }, errors: [] });
    expect(await fees()).toEqual([{ kind: "STANDALONE", status: "DRAFT", total: { amount: "5000" }, lines: [{ description: `Fee for late cancelling of order ${order.number}` }] }]);
  });

  it("refuses chargeFee in time or without a fee in the rule, and cancels without it", async () => {
    const [first, second] = await coming();
    await setRule({ freeHours: 0, late: "fee", fee: 5000 });
    expect((await cancel(first.id, true)).errors).toEqual([{ code: "VALIDATION", reason: "not_late", field: ["chargeFee"] }]);
    await setRule({ freeHours: 720, late: "ask", fee: 0 });
    expect((await cancel(first.id, true)).errors).toEqual([{ code: "VALIDATION", reason: "fee_missing", field: ["chargeFee"] }]);
    expect(await cancel(second.id)).toEqual({ salesOrder: { status: "CANCELLED" }, errors: [] });
    expect(await fees()).toEqual([]);
  });
});
