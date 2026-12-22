import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, newMockRecord, resetMock } from "./api";

// The records that one e2e test makes for itself (POST /mock/records) read through the API as the seed records do.

async function run<Data>(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const ORDER = "query($id: ID!) { order(id: $id) { number status customer { displayName } lines { description isBilled } appointments { id status assignees { fullName } } } }";
const INVOICE = "query($id: ID!) { invoice(id: $id) { number status isOverdue balance { amount } total { amount } payments { method } } }";

describe("fresh records of the mock", () => {
  beforeEach(() => resetMock());

  it("make an order with the next number and a visit of Dina Roy", async () => {
    const first = newMockRecord("order", { customer: "Jane Stone", services: ["Drain cleaning"], visit: { time: "15:00" } });
    const second = newMockRecord("order", {});
    expect(Number(second.number.slice(3))).toBe(Number(first.number.slice(3)) + 1);
    const { order } = await run<{ order: { number: string; status: string; customer: { displayName: string }; lines: { description: string }[]; appointments: { id: string; status: string; assignees: { fullName: string }[] }[] } }>(ORDER, { id: first.id });
    expect(order).toMatchObject({ number: first.number, status: "CONFIRMED", customer: { displayName: "Jane Stone" }, lines: [{ description: "Drain cleaning" }] });
    expect(order.appointments).toEqual([{ id: first.visitId, status: "SCHEDULED", assignees: [{ fullName: "Dina Roy" }] }]);
  });

  it("make a late invoice, and one partly paid in cash", async () => {
    const late = newMockRecord("invoice", { dueInDays: -5 });
    expect((await run<{ invoice: { status: string; isOverdue: boolean } }>(INVOICE, { id: late.id })).invoice).toMatchObject({ status: "OPEN", isOverdue: true });
    const partly = newMockRecord("invoice", { status: "PARTIALLY_PAID", cash: 1234 });
    expect(partly.number).toBe(`INV-${Number(late.number!.slice(4)) + 1}`);
    const { invoice } = await run<{ invoice: { balance: { amount: string }; total: { amount: string }; payments: { method: string }[] } }>(INVOICE, { id: partly.id });
    expect(BigInt(invoice.total.amount) - BigInt(invoice.balance.amount)).toBe(BigInt(1234));
    expect(invoice.payments).toEqual([{ method: "CASH" }]);
    const { order } = await run<{ order: { lines: { isBilled: boolean }[] } }>(ORDER, { id: partly.orderId });
    expect(order.lines.every((line) => line.isBilled)).toBe(true);
  });

  it("make an unread notice with the name given, the newest of all", async () => {
    newMockRecord("notification", { name: "Ivy Stone 1" });
    const { notifications } = await run<{ notifications: { nodes: { title: string; readAt: string | null; subject: { type: string } }[] } }>("query { notifications(first: 1) { nodes { title readAt subject { type } } } }");
    expect(notifications.nodes).toEqual([{ title: "New lead from the chat: Ivy Stone 1", readAt: null, subject: { type: "LEAD" } }]);
  });

  it("refuse a name that alpha does not have", () => {
    expect(() => newMockRecord("order", { customer: "Nobody Here" })).toThrow("No Customer is named Nobody Here.");
  });
});
