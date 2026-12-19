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
