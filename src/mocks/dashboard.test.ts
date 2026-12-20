import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { RoleName } from "./roles";

// PILOT-F7: the mock of ownerDashboard, for the first screen with the mock API. Each number is that of its list.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const DASHBOARD = `query($period: DateRange!) { ownerDashboard(period: $period) {
  revenue { amount } activeOrders newLeads unpaid { amount } overdue { amount } attention { reason since subject { type id label } }
} }`;
const LISTS = `{
  orders(filter: { status: [CONFIRMED, IN_PROGRESS, ON_HOLD] }, first: 200) { nodes { id } }
  invoices(status: [OPEN, PARTIALLY_PAID], first: 200) { nodes { balance { amount } } }
}`;
const YEAR = { from: "2000-01-01", to: "2100-12-31" };

type Dashboard = { revenue: { amount: string } | null; activeOrders: number | null; newLeads: number | null; unpaid: { amount: string } | null; attention: { reason: string }[] };

beforeEach(() => resetMock());

describe("ownerDashboard mock", () => {
  it("gives the numbers of the lists that the cards open", async () => {
    const { ownerDashboard } = await run<{ ownerDashboard: Dashboard }>(DASHBOARD, { period: YEAR });
    const lists = await run<{ orders: { nodes: unknown[] }; invoices: { nodes: { balance: { amount: string } }[] } }>(LISTS);
    expect(ownerDashboard.activeOrders).toBe(lists.orders.nodes.length);
    expect(ownerDashboard.unpaid?.amount).toBe(String(lists.invoices.nodes.reduce((sum, invoice) => sum + BigInt(invoice.balance.amount), BigInt(0))));
    expect(Number(ownerDashboard.revenue?.amount)).toBeGreaterThan(0);
    expect(ownerDashboard.newLeads).toBeGreaterThan(0);
    expect(ownerDashboard.attention.map((entry) => entry.reason)).toContain("CONVERSATION_WAITING");
  });

  it("leaves out the numbers whose list the person may not open", async () => {
    const { ownerDashboard } = await run<{ ownerDashboard: Dashboard }>(DASHBOARD, { period: YEAR }, "HR");
    expect(ownerDashboard).toMatchObject({ revenue: null, activeOrders: null, newLeads: null, unpaid: null, attention: [] });
  });
});

describe("the top unpaid invoices of the mock (PILOT-F7.D8)", () => {
  it("are open invoices of the list, overdue ones first, at most 5", async () => {
    const { ownerDashboard } = await run<{ ownerDashboard: { topUnpaid: { id: string; isOverdue: boolean }[] } }>("query ($period: DateRange!) { ownerDashboard(period: $period) { topUnpaid { id isOverdue } } }", { period: YEAR });
    const open = (await run<{ invoices: { nodes: { id: string }[] } }>("{ invoices(status: [OPEN, PARTIALLY_PAID], first: 200) { nodes { id } } }")).invoices.nodes.map((node) => node.id);
    const top = ownerDashboard.topUnpaid;
    expect(top.length).toBeGreaterThan(0);
    expect(top.length).toBeLessThanOrEqual(5);
    expect(top.every((invoice) => open.includes(invoice.id))).toBe(true);
    const firstOnTime = top.findIndex((invoice) => !invoice.isOverdue);
    expect(firstOnTime === -1 || top.slice(firstOnTime).every((invoice) => !invoice.isOverdue)).toBe(true);
  });

  it("lists recent payments only inside the period, like the server (PILOT-F7.D9)", async () => {
    const PAYMENTS = `query($period: DateTimeRange) { payments(status: [SUCCEEDED, PARTIALLY_REFUNDED, DISPUTED], period: $period, first: 200) { nodes { createdAt } } }`;
    type Payments = { payments: { nodes: { createdAt: string }[] } };
    const all = (await run<Payments>(PAYMENTS, { period: null })).payments.nodes.map((payment) => payment.createdAt).sort();
    expect(all.length).toBeGreaterThan(1);
    const period = { from: all[1], to: all[all.length - 1] };
    const some = (await run<Payments>(PAYMENTS, { period })).payments.nodes.map((payment) => payment.createdAt);
    expect(some.length).toBe(all.filter((at) => at >= period.from && at < period.to).length);
    expect(some.every((at) => at >= period.from && at < period.to)).toBe(true);
  });

  it("lists recent activity newest first, as many as asked (PILOT-F7.D10)", async () => {
    const ACTIVITY = `query($period: DateRange!, $first: Int) { ownerDashboard(period: $period) { recentActivity(first: $first) { title occurredAt subject { type } } } }`;
    type Answer = { ownerDashboard: { recentActivity: { title: string; occurredAt: string; subject: { type: string } }[] } };
    const entries = (await run<Answer>(ACTIVITY, { period: YEAR })).ownerDashboard.recentActivity;
    expect(entries).toHaveLength(10);
    expect(entries.map((entry) => entry.occurredAt)).toEqual([...entries.map((entry) => entry.occurredAt)].sort().reverse());
    expect(new Set(entries.map((entry) => entry.subject.type)).size).toBeGreaterThan(0);
    expect((await run<Answer>(ACTIVITY, { period: YEAR, first: 3 })).ownerDashboard.recentActivity).toHaveLength(3);
  });
});

describe("the orders by status of the mock (PILOT-F7.D24)", () => {
  const STATUSES = "query ($period: DateRange!) { ownerDashboard(period: $period) { orderStatuses { status count waiting completedFrom completedTo } } }";
  const LIST = "query ($filter: SalesOrderFilter) { orders(filter: $filter, first: 200) { totalCount nodes { id } } }";
  type Bar = { status: string; count: number; waiting: number; completedFrom: string | null; completedTo: string | null };

  it("equal the orders list of each status, completed ones of this week only", async () => {
    const bars = (await run<{ ownerDashboard: { orderStatuses: Bar[] } }>(STATUSES, { period: YEAR })).ownerDashboard.orderStatuses;
    expect(bars.map((bar) => bar.status)).toEqual(["REQUESTED", "CONFIRMED", "IN_PROGRESS", "ON_HOLD", "COMPLETED"]);
    for (const bar of bars) {
      const completedIn = bar.completedFrom ? { from: bar.completedFrom, to: bar.completedTo } : null;
      const list = (await run<{ orders: { nodes: unknown[] } }>(LIST, { filter: { status: [bar.status], completedIn } })).orders;
      expect(bar.count, bar.status).toBe(list.nodes.length);
    }
    const completed = bars.at(-1)!;
    expect(completed.completedFrom).not.toBeNull();
    // alpha has an order completed three weeks ago, which this week leaves out.
    const all = (await run<{ orders: { nodes: unknown[] } }>(LIST, { filter: { status: ["COMPLETED"] } })).orders;
    expect(completed.count).toBeLessThan(all.nodes.length);
  });

  it("are null without order.read", async () => {
    const answer = await run<{ ownerDashboard: { orderStatuses: Bar[] | null } }>(STATUSES, { period: YEAR }, "HR");
    expect(answer.ownerDashboard.orderStatuses).toBeNull();
  });
});
