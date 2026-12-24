import {
  execute,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  isUnionType,
  parse,
  type GraphQLInputType,
  type GraphQLNamedType,
  type GraphQLObjectType,
} from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { mockSession, mockStaffSchema, resetMock, storeOf } from "./api";
import { MOCK_NOW, TENANTS } from "./fixtures";
import type { RoleName } from "./roles";
import { allowedEvents, Catalog } from "./store";

// MVP-I1: the mock answers every operation of the staff schema, with the MVP transitions of docs/state-machines.md.

const context = (role: RoleName = "Owner"): GraphQLContext => ({
  requestId: "t",
  request: new Request("http://test/"),
  session: mockSession("alpha", role),
  idempotencyKey: null,
});

async function run(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue: context(role) });
  return JSON.parse(JSON.stringify({ data: result.data, errors: result.errors?.map((error) => ({ message: error.message, path: error.path })) }));
}

// A selection of every field up to a depth, so that each field of each type is resolved once.
function selection(type: GraphQLNamedType, depth: number): string {
  if (isInterfaceType(type) || isUnionType(type)) return "{ __typename }";
  if (!isObjectType(type)) return "";
  if (depth > 2) return type.getFields().id ? "{ id }" : "{ __typename }";
  const fields = Object.values(type.getFields())
    .filter((field) => field.args.every((arg) => !isNonNullType(arg.type)))
    .map((field) => `${field.name} ${selection(getNamedType(field.type), depth + 1)}`);
  return `{ ${fields.join(" ")} }`;
}

function sample(type: GraphQLInputType): unknown {
  if (isNonNullType(type)) return sample(type.ofType);
  if (isListType(type)) return [sample(type.ofType)];
  if (isEnumType(type)) return type.getValues()[0].value;
  if (isInputObjectType(type)) {
    return Object.fromEntries(
      Object.values(type.getFields())
        .filter((field) => isNonNullType(field.type))
        .map((field) => [field.name, sample(field.type)]),
    );
  }
  switch (type.name) {
    case "Int":
      return 1;
    case "Boolean":
      return true;
    case "DateTime":
      return MOCK_NOW;
    case "Date":
      return MOCK_NOW.slice(0, 10);
    case "JSON":
      return {};
    case "BigInt":
      return "100";
    case "Decimal":
      return "1.00";
    default:
      return "x";
  }
}

/** An operation of one root field with its required arguments, selecting `select` or every field. */
function operation(kind: "query" | "mutation", root: GraphQLObjectType, name: string, select?: string) {
  const field = root.getFields()[name];
  const required = field.args.filter((arg) => isNonNullType(arg.type));
  const variables = Object.fromEntries(required.map((arg) => [arg.name, sample(arg.type)]));
  const definitions = required.map((arg) => `$${arg.name}: ${arg.type.toString()}`).join(", ");
  const passed = required.map((arg) => `${arg.name}: $${arg.name}`).join(", ");
  const head = definitions ? `${kind}(${definitions})` : kind;
  const call = passed ? `${name}(${passed})` : name;
  return { text: `${head} { ${call} ${select ?? selection(getNamedType(field.type), 0)} }`, variables };
}

beforeEach(() => resetMock());

describe("mock contract", () => {
  it.each([
    ["query", () => staffSchema.getQueryType()!],
    ["mutation", () => staffSchema.getMutationType()!],
  ] as const)("answers every %s of the staff schema without errors", async (kind, root) => {
    const failures: string[] = [];
    for (const name of Object.keys(root().getFields())) {
      const { text, variables } = operation(kind, root(), name);
      const result = await run(text, variables);
      if (result.errors) failures.push(`${name}: ${result.errors[0].message} at ${result.errors[0].path?.join(".")}`);
    }
    expect(failures).toEqual([]);
  });

  it("has a record in every MVP status of each workflow", () => {
    const catalog = new Catalog(staffSchema);
    const store = storeOf(TENANTS[0].id);
    const missing: string[] = [];
    for (const [type, machine] of catalog.machineOfType) {
      const present = new Set(store.all(type).map((record) => String(record.status).toLowerCase()));
      for (const status of machine.statuses) if (!present.has(status)) missing.push(`${type}: ${status}`);
    }
    expect(catalog.machineOfType.size).toBeGreaterThanOrEqual(5);
    expect(missing).toEqual([]);
  });
});

// #253: "On my way" is offered only where appointmentDepart allows it, as in src/modules/schedule.
describe("steps of a visit in the mock", () => {
  it("offer 'on my way' for a visit at an address, and not for one at the location", () => {
    const catalog = new Catalog(staffSchema);
    const store = storeOf(TENANTS[0].id);
    const anyone = { can: () => true } as unknown as Parameters<typeof allowedEvents>[2];
    const scheduled = (kind: string) => store.all("Appointment").find((visit) => visit.status === "SCHEDULED" && visit.kind === kind)!;
    expect(allowedEvents(catalog, scheduled("ON_SITE"), anyone)).toContain("departed");
    const atLocation = allowedEvents(catalog, scheduled("ON_PREMISES"), anyone);
    expect(atLocation).toContain("started");
    expect(atLocation).not.toContain("departed");
  });
});

describe("transitions in the mock", () => {
  const ORDERS = "{ orders(first: 100) { nodes { id status version allowedEvents } } }";
  const CONFIRM =
    "mutation($id: ID!, $version: Int) { orderConfirm(id: $id, version: $version) { salesOrder { id status version allowedEvents } errors { code reason message } } }";

  async function orderIn(status: string, role: RoleName = "Owner") {
    const orders = (await run(ORDERS, {}, role)).data.orders.nodes as { id: string; status: string; allowedEvents: string[] }[];
    return orders.find((order) => order.status === status)!;
  }

  it("confirms a requested order, offers the next events, and refuses to confirm it again", async () => {
    const requested = await orderIn("REQUESTED");
    expect(requested.allowedEvents).toEqual(expect.arrayContaining(["confirmed", "declined", "customer_cancelled"]));
    // A timer is not offered to people.
    expect(requested.allowedEvents).not.toContain("request_expired");

    const confirmed = (await run(CONFIRM, { id: requested.id })).data.orderConfirm;
    expect(confirmed.errors).toEqual([]);
    expect(confirmed.salesOrder.status).toBe("CONFIRMED");
    expect(confirmed.salesOrder.allowedEvents).toEqual(expect.arrayContaining(["customer_cancelled", "business_cancelled"]));
    expect(confirmed.salesOrder.allowedEvents).not.toContain("confirmed");

    const again = (await run(CONFIRM, { id: requested.id })).data.orderConfirm;
    expect(again.errors[0].code).toBe("INVALID_TRANSITION");
    expect(again.salesOrder.status).toBe("CONFIRMED");
  });

  it("refuses an old version with the current record", async () => {
    const requested = await orderIn("REQUESTED");
    const old = (await run(CONFIRM, { id: requested.id, version: 99 })).data.orderConfirm;
    expect(old.errors[0]).toMatchObject({ code: "CONFLICT", reason: "version_old" });
    expect(old.salesOrder.status).toBe("REQUESTED");
  });

  it("offers only the events that the role may send", async () => {
    expect((await orderIn("REQUESTED", "Finance")).allowedEvents).toEqual([]);
  });

  describe("hold, release and rework of an order (PILOT-B6.6, #450)", () => {
    const ORDER = "salesOrder { id status holdReason allowedEvents appointments { id status } } errors { code reason field }";
    const HOLD = `mutation($id: ID!, $reason: HoldReason!, $comment: String) { orderHold(id: $id, reason: $reason, comment: $comment) { ${ORDER} } }`;
    const RELEASE = `mutation($id: ID!) { orderRelease(id: $id) { ${ORDER} } }`;
    const REWORK = `mutation($id: ID!, $reason: String!) { orderRework(id: $id, reason: $reason) { ${ORDER} } }`;
    const tasksOf = (orderId: string) => storeOf(TENANTS[0].id).all("Task").filter((task) => (task.subject as { id?: string } | null)?.id === orderId);

    it("puts a confirmed order on hold with its reason, cancels its open visits, and gives the office a task", async () => {
      const confirmed = await orderIn("CONFIRMED");
      expect(confirmed.allowedEvents).toContain("hold_placed");
      const held = (await run(HOLD, { id: confirmed.id, reason: "PARTS", comment: "The compressor is on order." })).data.orderHold;
      expect(held.errors).toEqual([]);
      expect(held.salesOrder).toMatchObject({ status: "ON_HOLD", holdReason: "PARTS" });
      expect(held.salesOrder.allowedEvents).toEqual(expect.arrayContaining(["hold_released", "business_cancelled"]));
      expect(held.salesOrder.appointments.every((visit: { status: string }) => !["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED"].includes(visit.status))).toBe(true);
      expect(tasksOf(confirmed.id)).toEqual([expect.objectContaining({ assignee: null, doneAt: null, title: expect.stringMatching(/ is on hold: plan how it goes on$/) })]);
      // A second hold is no transition.
      expect((await run(HOLD, { id: confirmed.id, reason: "PARTS" })).data.orderHold.errors[0].code).toBe("INVALID_TRANSITION");
    });

    it("refuses a hold while a visit of the order runs", async () => {
      const running = (await run(ORDERS)).data.orders.nodes.find((order: { status: string; id: string }) => order.status === "IN_PROGRESS" && storeOf(TENANTS[0].id).all("Appointment").some((visit) => (visit.order as { id?: string }).id === order.id && visit.status === "IN_PROGRESS"));
      const answer = (await run(HOLD, { id: running.id, reason: "CUSTOMER" })).data.orderHold;
      expect(answer.errors[0]).toMatchObject({ code: "GUARD_FAILED", reason: "visit_running" });
      expect(answer.salesOrder.status).toBe("IN_PROGRESS");
    });

    it("releases an order to confirmed without started work, and to in progress after it", async () => {
      const confirmed = await orderIn("CONFIRMED");
      await run(HOLD, { id: confirmed.id, reason: "PAYMENT" });
      expect((await run(RELEASE, { id: confirmed.id })).data.orderRelease.salesOrder).toMatchObject({ status: "CONFIRMED", holdReason: null });

      const onHold = await orderIn("ON_HOLD");
      const store = storeOf(TENANTS[0].id);
      const visit = store.all("Appointment").find((entry) => (entry.order as { id?: string }).id === onHold.id)!;
      visit.status = "INCOMPLETE";
      expect((await run(RELEASE, { id: onHold.id })).data.orderRelease.salesOrder).toMatchObject({ status: "IN_PROGRESS", holdReason: null });
      expect((await run(RELEASE, { id: onHold.id })).data.orderRelease.errors[0].code).toBe("INVALID_TRANSITION");
    });

    it("opens a completed order again with a reason, and never a closed one", async () => {
      const completed = await orderIn("COMPLETED");
      expect(completed.allowedEvents).toContain("rework_opened");
      expect((await run(REWORK, { id: completed.id, reason: " " })).data.orderRework.errors[0]).toMatchObject({ code: "VALIDATION", reason: "required", field: ["reason"] });
      expect((await run(REWORK, { id: completed.id, reason: "The drain is blocked again." })).data.orderRework).toMatchObject({ salesOrder: { status: "IN_PROGRESS" }, errors: [] });
      const closed = await orderIn("CLOSED");
      expect((await run(REWORK, { id: closed.id, reason: "More work" })).data.orderRework.errors[0].code).toBe("INVALID_TRANSITION");
    });

    it("lets only a role with order.manage hold an order", async () => {
      const confirmed = await orderIn("CONFIRMED", "Finance");
      expect(confirmed.allowedEvents).not.toContain("hold_placed");
    });
  });

  it("records cash for an order, which lowers its balance", async () => {
    const confirmed = await orderIn("CONFIRMED");
    const PAY = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { status amount { amount } order { balance { amount } } } errors { code } } }";
    const { customer, balance } = (await run("query($id: ID!) { order(id: $id) { customer { id } balance { amount } } }", { id: confirmed.id })).data.order;
    const input = { customerId: customer.id, method: "CASH", amount: { amount: "100", currency: "USD" }, allocations: [], orderId: confirmed.id };
    const answer = (await run(PAY, { input })).data.paymentRecordOffline;
    expect(answer).toEqual({ payment: { status: "SUCCEEDED", amount: { amount: "100" }, order: { balance: { amount: String(BigInt(balance.amount) - BigInt(100)) } } }, errors: [] });
  });
});
