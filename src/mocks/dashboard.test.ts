import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { alphaLocationIdsOf, mockSession, mockStaffSchema, resetMock, storeOf } from "./api";
import type { RoleName } from "./roles";

// PILOT-F7: the mock of ownerDashboard, for the first screen with the mock API. Each number is that of its list.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner", locationIds: string[] | null = null) {
  const session = { ...mockSession("alpha", role)!, locationIds };
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session, idempotencyKey: null };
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

describe("ownerDashboard mock at one location (PILOT-F7.D25)", () => {
  const AT = `query($period: DateRange!, $locationId: ID) { ownerDashboard(period: $period, locationId: $locationId) {
    revenue { amount } activeOrders newLeads unpaid { amount } topUnpaid { id }
  } }`;
  const LISTS_AT = `query($locationId: ID) {
    orders(filter: { status: [CONFIRMED, IN_PROGRESS, ON_HOLD], locationId: $locationId }, first: 200) { nodes { id } }
    invoices(status: [OPEN, PARTIALLY_PAID], locationId: $locationId, first: 200) { nodes { id balance { amount } } }
    payments(status: [SUCCEEDED, PARTIALLY_REFUNDED], locationId: $locationId, first: 200) { nodes { amount { amount } refunded { amount } } }
  }`;
  type Lists = { orders: { nodes: unknown[] }; invoices: { nodes: { id: string; balance: { amount: string } }[] }; payments: { nodes: { amount: { amount: string }; refunded: { amount: string } | null }[] } };
  type Numbers = { revenue: { amount: string }; activeOrders: number; newLeads: number; unpaid: { amount: string }; topUnpaid: { id: string }[] };
  const total = (values: string[]) => String(values.reduce((sum, value) => sum + BigInt(value), BigInt(0)));

  it("gives at each location the numbers of the lists of that location, and New leads of all locations", async () => {
    const all = (await run<{ ownerDashboard: Numbers }>(AT, { period: YEAR })).ownerDashboard;
    const counted = { activeOrders: 0, unpaid: BigInt(0) };
    for (const name of ["North", "South"]) {
      const [locationId] = alphaLocationIdsOf([name])!;
      const here = (await run<{ ownerDashboard: Numbers }>(AT, { period: YEAR, locationId })).ownerDashboard;
      const lists = await run<Lists>(LISTS_AT, { locationId });
      expect(here.activeOrders).toBe(lists.orders.nodes.length);
      expect(here.unpaid.amount).toBe(total(lists.invoices.nodes.map((invoice) => invoice.balance.amount)));
      expect(here.revenue.amount).toBe(String(BigInt(total(lists.payments.nodes.map((payment) => payment.amount.amount))) - BigInt(total(lists.payments.nodes.map((payment) => payment.refunded?.amount ?? "0")))));
      expect(here.topUnpaid.every((invoice) => lists.invoices.nodes.some((open) => open.id === invoice.id))).toBe(true);
      expect(here.newLeads).toBe(all.newLeads);
      counted.activeOrders += here.activeOrders;
      counted.unpaid += BigInt(here.unpaid.amount);
    }
    // Every order and invoice is at one location, so the two together are the whole company.
    expect(counted.activeOrders).toBe(all.activeOrders);
    expect(String(counted.unpaid)).toBe(all.unpaid.amount);
    expect(counted.activeOrders).toBeGreaterThan(0);
  });

  it("refuses a location outside the locations of the person", async () => {
    const [north] = alphaLocationIdsOf(["North"])!;
    const [south] = alphaLocationIdsOf(["South"])!;
    await expect(run(AT, { period: YEAR, locationId: north }, "Owner", [south])).rejects.toThrow("The location is outside the locations of the person.");
    await expect(run(AT, { period: YEAR, locationId: south }, "Owner", [south])).resolves.toBeDefined();
  });
});

describe("Revenue of the mock with a partly refunded payment (PILOT-F7.D25)", () => {
  const REVENUE = `query($period: DateRange!) { ownerDashboard(period: $period) { revenue { amount } } }`;
  const RECEIVED = `query($period: DateTimeRange!) { payments(status: [SUCCEEDED, PARTIALLY_REFUNDED, DISPUTED], period: $period, first: 200) { nodes { amount { amount } refunded { amount } } } }`;
  type Received = { payments: { nodes: { amount: { amount: string }; refunded: { amount: string } }[] } };

  it("counts what the company kept: the payments of the list less what was refunded of them", async () => {
    const store = storeOf(mockSession("alpha", "Owner")!.tenantId);
    const payment = store.all("Payment").find((record) => record.status === "SUCCEEDED")!;
    const day = "2026-01-15";
    Object.assign(payment, { createdAt: `${day}T12:00:00.000Z`, status: "PARTIALLY_REFUNDED", amount: { __typename: "Money", amount: "10000", currency: "USD" }, refunded: { __typename: "Money", amount: "2500", currency: "USD" } });
    const period = { from: day, to: day };
    const revenue = (await run<{ ownerDashboard: { revenue: { amount: string } } }>(REVENUE, { period })).ownerDashboard.revenue.amount;
    const listed = (await run<Received>(RECEIVED, { period: { from: `${day}T00:00:00.000Z`, to: "2026-01-16T00:00:00.000Z" } })).payments.nodes;
    expect(listed).toEqual([{ amount: { amount: "10000" }, refunded: { amount: "2500" } }]);
    expect(revenue).toBe("7500");
  });

  it("counts a disputed payment, as the server does", async () => {
    const store = storeOf(mockSession("alpha", "Owner")!.tenantId);
    const payment = store.all("Payment").find((record) => record.status === "SUCCEEDED")!;
    Object.assign(payment, { createdAt: "2026-01-20T12:00:00.000Z", status: "DISPUTED", amount: { __typename: "Money", amount: "4000", currency: "USD" }, refunded: { __typename: "Money", amount: "0", currency: "USD" } });
    expect((await run<{ ownerDashboard: { revenue: { amount: string } } }>(REVENUE, { period: { from: "2026-01-20", to: "2026-01-20" } })).ownerDashboard.revenue.amount).toBe("4000");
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

describe("the cash of this week in the mock (PILOT-F7.D17)", () => {
  it("gives seven days from Monday, each the open invoices due that day", async () => {
    const { ownerDashboard } = await run<{ ownerDashboard: { cashWeek: { date: string; amount: { amount: string } }[] } }>(
      "query($period: DateRange!) { ownerDashboard(period: $period) { cashWeek { date amount { amount } } } }",
      { period: YEAR },
    );
    const days = ownerDashboard.cashWeek;
    expect(days).toHaveLength(7);
    expect(new Date(days[0].date).getUTCDay()).toBe(1);
    for (const day of days) {
      const list = await run<{ invoices: { nodes: { balance: { amount: string } }[] } }>(
        "query($due: DateRange) { invoices(status: [OPEN, PARTIALLY_PAID], due: $due, first: 200) { nodes { balance { amount } } } }",
        { due: { from: day.date, to: day.date } },
      );
      expect(day.amount.amount).toBe(String(list.invoices.nodes.reduce((sum, invoice) => sum + BigInt(invoice.balance.amount), BigInt(0))));
    }
  });

  it("is null for a person who may not open the invoices", async () => {
    const { ownerDashboard } = await run<{ ownerDashboard: { cashWeek: unknown } }>("query($period: DateRange!) { ownerDashboard(period: $period) { cashWeek { date } } }", { period: YEAR }, "HR");
    expect(ownerDashboard.cashWeek).toBeNull();
  });
});

describe("the conversion of the mock (PILOT-F7.D16)", () => {
  it("gives the last 30 days, each count that of its leads list", async () => {
    type Conversion = { from: string; to: string; leads: number; quoted: number | null; won: number };
    const { ownerDashboard } = await run<{ ownerDashboard: { conversion: Conversion } }>("query($period: DateRange!) { ownerDashboard(period: $period) { conversion { from to leads quoted won } } }", { period: YEAR });
    const { conversion } = ownerDashboard;
    expect(Math.round((Date.parse(conversion.to) - Date.parse(conversion.from)) / 86_400_000)).toBe(29);
    const period = { from: `${conversion.from}T00:00:00.000Z`, to: new Date(Date.parse(conversion.to) + 86_400_000).toISOString() };
    const count = async (filter: Record<string, unknown>) =>
      (await run<{ leads: { totalCount: number } }>("query($filter: LeadFilter) { leads(filter: $filter, first: 1) { totalCount } }", { filter: { period, ...filter } })).leads.totalCount;
    expect(conversion.leads).toBe(await count({}));
    expect(conversion.quoted).toBe(await count({ quoted: true }));
    expect(conversion.won).toBe(await count({ status: ["WON"] }));
    expect(conversion.leads).toBeGreaterThan(0);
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

describe("the team today of the mock (PILOT-F7.D22)", () => {
  const TEAM = "query ($period: DateRange!) { ownerDashboard(period: $period) { teamToday { employee { id fullName } status awayUntil visits } } }";
  const VISITS = "query ($period: DateTimeRange!, $employeeIds: [ID!]) { appointments(period: $period, employeeIds: $employeeIds, first: 100) { totalCount } }";
  const TENANT = "query { tenant { timeZone } }";
  type Row = { employee: { id: string; fullName: string }; status: string; awayUntil: string | null; visits: number };

  it("counts the visits of today as the visits list of each employee", async () => {
    const rows = (await run<{ ownerDashboard: { teamToday: Row[] } }>(TEAM, { period: YEAR })).ownerDashboard.teamToday;
    expect(rows.length).toBeGreaterThan(1);
    const zone = (await run<{ tenant: { timeZone: string } }>(TENANT, {})).tenant.timeZone;
    const date = dateInZone(new Date(), zone);
    const day = { from: zonedToUtcOrThrow(date, "00:00", zone).toISOString(), to: zonedToUtcOrThrow(addDays(date, 1), "00:00", zone).toISOString() };
    for (const row of rows) {
      const list = (await run<{ appointments: { totalCount: number } }>(VISITS, { period: day, employeeIds: [row.employee.id] })).appointments;
      expect(row.visits, row.employee.fullName).toBe(list.totalCount);
      expect(["WORKING", "AWAY", "OFF"]).toContain(row.status);
      expect(row.awayUntil === null).toBe(row.status !== "AWAY");
    }
  });

  it("is null without employee.read", async () => {
    const answer = await run<{ ownerDashboard: { teamToday: Row[] | null } }>(TEAM, { period: YEAR }, "Finance");
    expect(answer.ownerDashboard.teamToday).toBeNull();
  });
});

describe("the customers of the mock (PILOT-F7.D23)", () => {
  const BLOCK = "query ($period: DateRange!) { ownerDashboard(period: $period) { newCustomers { count from to } topCustomers { customer { id } amount { amount } from to } } }";
  const CUSTOMERS = "query ($filter: CustomerFilter) { customers(filter: $filter, first: 200) { nodes { id } } }";
  const PAYMENTS = "query ($customerId: ID, $status: [PaymentStatus!], $period: DateTimeRange) { payments(customerId: $customerId, status: $status, period: $period, first: 200) { nodes { amount { amount } } } }";
  type Block = { newCustomers: { count: number; from: string; to: string }; topCustomers: { customer: { id: string }; amount: { amount: string }; from: string; to: string }[] };

  it("equal the customers list and each customer's payments list", async () => {
    const answer = (await run<{ ownerDashboard: Block }>(BLOCK, { period: YEAR })).ownerDashboard;
    const created = (await run<{ customers: { nodes: unknown[] } }>(CUSTOMERS, { filter: { created: { from: answer.newCustomers.from, to: answer.newCustomers.to } } })).customers;
    expect(answer.newCustomers.count).toBe(created.nodes.length);
    expect(answer.topCustomers.length).toBeGreaterThan(0);
    for (const row of answer.topCustomers) {
      const list = (await run<{ payments: { nodes: { amount: { amount: string } }[] } }>(PAYMENTS, { customerId: row.customer.id, status: ["SUCCEEDED", "PARTIALLY_REFUNDED"], period: { from: row.from, to: row.to } })).payments;
      expect(row.amount.amount).toBe(String(list.nodes.reduce((sum, node) => sum + BigInt(node.amount.amount), BigInt(0))));
    }
  });

  it("are null without customer.read", async () => {
    const answer = (await run<{ ownerDashboard: { newCustomers: unknown; topCustomers: unknown } }>(BLOCK, { period: YEAR }, "HR")).ownerDashboard;
    expect(answer.newCustomers).toBeNull();
    expect(answer.topCustomers).toBeNull();
  });
});
