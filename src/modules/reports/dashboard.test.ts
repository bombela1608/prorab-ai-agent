import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { CREATED_EVENT, INVOICE, LEAD, PAYMENT, QUOTE, SALES_ORDER } from "@/platform/transitions";
import { countQueries } from "../../../test/count-queries";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { BOARD_LEAD_STATUSES, changeOf, DASHBOARD_WEEKS, ORDER_STATUS_BARS, periodOfDays, weekOf, weeksUpTo } from "./dashboard";

// PILOT-F7, "Done when" 2: each number of the dashboard equals the sum or count of the list that it opens, read with the
// list's own query and the same filters.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const DAY_MS = 86_400_000;
const ZONE = "America/Chicago";

const DASHBOARD = `query($period: DateRange!, $locationId: ID) {
  ownerDashboard(period: $period, locationId: $locationId) { revenue { amount currency } revenueChange activeOrders newLeads unpaid { amount } overdue { amount } }
}`;
const PAYMENTS = "query($status: [PaymentStatus!], $period: DateTimeRange, $locationId: ID) { payments(status: $status, period: $period, locationId: $locationId, first: 100) { nodes { amount { amount } } totalCount } }";
const ORDERS = "query($filter: SalesOrderFilter) { orders(filter: $filter, first: 100) { nodes { id } totalCount } }";
const LEADS = "query($filter: LeadFilter) { leads(filter: $filter, first: 100) { nodes { id } totalCount } }";
const INVOICES = "query($status: [InvoiceStatus!], $overdue: Boolean, $locationId: ID) { invoices(status: $status, overdue: $overdue, locationId: $locationId, first: 100) { nodes { balance { amount } } totalCount } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let mainLocation: string;
let otherLocation: string;
let period: { from: string; to: string };
let instants: { from: string; to: string };

const run = (login: TestLogin, query: string, variables: Record<string, unknown> = {}) => staff(company.slug, login.cookie, query, variables);
const sum = (nodes: { amount?: { amount: string }; balance?: { amount: string } }[]) => nodes.reduce((total, node) => total + BigInt((node.amount ?? node.balance)!.amount), BigInt(0));

afterAll(async () => {
  await owner.$disconnect();
});

/** When the records made here directly were created, long before the changes the activity block shows. */
const LONG_AGO = new Date(Date.now() - 800 * DAY_MS);

/**
 * Gives each lead, order, invoice, payment and quote of the company that this file made directly its one `created` entry, as
 * the modules do: the history check of src/platform/transitions runs over the whole database, alongside this file.
 */
async function giveCreated(tenantId: string) {
  for (const flow of [LEAD, SALES_ORDER, INVOICE, PAYMENT, QUOTE]) {
    const rows = await owner.$queryRawUnsafe<{ id: string }[]>(
      `select r.id from "${flow.machine}" r where r.tenant_id = $1::uuid
       and not exists (select 1 from state_transition s where s.entity_type = $2 and s.entity_id = r.id and s.event = $3)`,
      tenantId,
      flow.machine,
      CREATED_EVENT,
    );
    await owner.stateTransition.createMany({
      data: rows.map((row) => ({ id: newId(), tenantId, entityType: flow.machine, entityId: row.id, event: CREATED_EVENT, toState: flow.initial, actorType: "system", eventId: newId(), occurredAt: LONG_AGO })),
    });
  }
}

beforeAll(async () => {
  founder = await createLogin(owner, "Dana Dashboard");
  company = await createStaffCompany(owner, founder);
  const tenantId = company.id;
  mainLocation = (await owner.location.findFirstOrThrow({ where: { tenantId } })).id;
  otherLocation = newId();
  await owner.location.create({ data: { id: otherLocation, tenantId, name: "North", timeZone: ZONE, businessHours: { weekly: {}, exceptions: [] } } });
  const customerId = newId();
  await owner.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName: "Carl Customer" } });

  // This month so far, in the zone of the company: from the first day to today.
  const today = dateInZone(new Date(), ZONE);
  period = { from: `${today.slice(0, 8)}01`, to: today };
  const range = periodOfDays(period, ZONE);
  instants = { from: range.from.toISOString(), to: range.to.toISOString() };
  const inPeriod = new Date(range.from.getTime() + 60_000);
  const before = new Date(range.from.getTime() - DAY_MS);

  let number = 0;
  const order = async (status: string, locationId: string) => {
    const id = newId();
    number += 1;
    await owner.salesOrder.create({
      data: { id, tenantId, number: `SO-${number}`, customerId, locationId, status, holdReason: status === "on_hold" ? "parts" : null, subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member" },
    });
    return id;
  };
  const activeHere = await order("confirmed", mainLocation);
  await order("in_progress", mainLocation);
  await order("on_hold", otherLocation);
  await order("requested", mainLocation);
  await order("completed", mainLocation);

  const payment = (amount: number, status: string, createdAt: Date, orderId: string | null = null) =>
    owner.payment.create({
      data: { id: newId(), tenantId, customerId, orderId, method: "cash", status, amount: BigInt(amount), currency: "USD", receivedOn: createdAt, idempotencyKey: newId(), createdAt },
    });
  await payment(10_000, "succeeded", inPeriod);
  await payment(2_500, "succeeded", inPeriod, activeHere);
  await payment(700, "cancelled", inPeriod);
  await payment(5_000, "succeeded", before);

  const invoice = async (status: string, balance: number, dueAt: Date, orderId: string | null = null) => {
    number += 1;
    await owner.invoice.create({
      data: {
        id: newId(), tenantId, number: `INV-${number}`, customerId, orderId, kind: "standalone", status, issuedAt: before, dueAt,
        subtotal: BigInt(balance), taxTotal: BigInt(0), total: BigInt(balance), balance: BigInt(balance), currency: "USD",
      },
    });
  };
  await invoice("open", 30_000, new Date(Date.now() + 10 * DAY_MS));
  await invoice("partially_paid", 4_000, new Date(Date.now() - DAY_MS), activeHere);
  await invoice("paid", 0, before);

  const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId } });
  const stage = await owner.pipelineStage.findFirstOrThrow({ where: { tenantId } });
  for (const createdAt of [inPeriod, inPeriod, before]) {
    await owner.lead.create({ data: { id: newId(), tenantId, sourceId: source.id, stageId: stage.id, contactName: "Lena Lead", currency: "USD", createdAt } });
  }
  await giveCreated(tenantId);
});

describe("the numbers of the dashboard", () => {
  for (const locationId of [null, "main"] as const) {
    it(`equal the lists they open, ${locationId ? "for one location" : "for all locations"}`, async () => {
      const location = locationId ? mainLocation : null;
      const answer = await run(founder, DASHBOARD, { period, locationId: location });
      expect(answer.errors).toBeUndefined();
      const dashboard = answer.data!.ownerDashboard;

      const payments = (await run(founder, PAYMENTS, { status: ["SUCCEEDED", "PARTIALLY_REFUNDED", "DISPUTED"], period: instants, locationId: location })).data!.payments;
      expect(BigInt(dashboard.revenue.amount)).toBe(sum(payments.nodes));
      const orders = (await run(founder, ORDERS, { filter: { status: ["CONFIRMED", "IN_PROGRESS", "ON_HOLD"], locationId: location } })).data!.orders;
      expect(dashboard.activeOrders).toBe(orders.totalCount);
      expect(dashboard.activeOrders).toBe(orders.nodes.length);
      const leads = (await run(founder, LEADS, { filter: { period: instants } })).data!.leads;
      expect(dashboard.newLeads).toBe(leads.totalCount);
      const unpaid = (await run(founder, INVOICES, { status: ["OPEN", "PARTIALLY_PAID"], locationId: location })).data!.invoices;
      expect(BigInt(dashboard.unpaid.amount)).toBe(sum(unpaid.nodes));
      const overdue = (await run(founder, INVOICES, { overdue: true, locationId: location })).data!.invoices;
      expect(BigInt(dashboard.overdue.amount)).toBe(sum(overdue.nodes));
    });
  }

  it("count what the period and the location hold, and leads of all locations", async () => {
    const all = (await run(founder, DASHBOARD, { period })).data!.ownerDashboard;
    expect(all).toMatchObject({ revenue: { amount: "12500", currency: "USD" }, activeOrders: 3, newLeads: 2, unpaid: { amount: "34000" }, overdue: { amount: "4000" } });
    // 12,500 against 5,000 in the days right before, if the month has started more than a day ago; else the day before.
    const north = (await run(founder, DASHBOARD, { period, locationId: otherLocation })).data!.ownerDashboard;
    expect(north).toMatchObject({ revenue: { amount: "0" }, activeOrders: 1, newLeads: 2, unpaid: { amount: "0" }, overdue: { amount: "0" } });
  });

  // PILOT-F7.D8: the block "Unpaid" shows up to 5 open invoices, overdue ones first by due date, then the largest balance.
  it("list the top unpaid invoices from the list of open invoices, overdue ones first", async () => {
    const answer = await run(founder, "query($period: DateRange!) { ownerDashboard(period: $period) { topUnpaid { id isOverdue balance { amount } } } }", { period });
    expect(answer.errors).toBeUndefined();
    const top = answer.data!.ownerDashboard.topUnpaid as { id: string; isOverdue: boolean; balance: { amount: string } }[];
    expect(top.map((invoice) => [invoice.isOverdue, invoice.balance.amount])).toEqual([[true, "4000"], [false, "30000"]]);
    const listed = (await run(founder, "query { invoices(status: [OPEN, PARTIALLY_PAID], first: 100) { nodes { id } } }")).data!.invoices.nodes.map((node: { id: string }) => node.id);
    expect(top.every((invoice) => listed.includes(invoice.id))).toBe(true);
  });

  // Review of #506: issuing always sets a due date, but an open invoice without one must not drop out of the block.
  it("keep an open invoice without a due date among the ones not overdue", async () => {
    const TOP = "query($period: DateRange!) { ownerDashboard(period: $period) { topUnpaid { id isOverdue balance { amount } } } }";
    const before = (await run(founder, TOP, { period })).data!.ownerDashboard.topUnpaid as { id: string; isOverdue: boolean }[];
    const notLate = before.find((invoice) => !invoice.isOverdue)!;
    const { dueAt } = await owner.invoice.findUniqueOrThrow({ where: { id: notLate.id }, select: { dueAt: true } });
    await owner.invoice.update({ where: { id: notLate.id }, data: { dueAt: null } });
    try {
      const after = (await run(founder, TOP, { period })).data!.ownerDashboard.topUnpaid as { id: string }[];
      expect(after.map((invoice) => invoice.id)).toEqual(before.map((invoice) => invoice.id));
    } finally {
      await owner.invoice.update({ where: { id: notLate.id }, data: { dueAt } });
    }
  });

  it("leave out a number whose list the person may not open", async () => {
    const hr = await createLogin(owner, "Hana HR");
    await addMember(owner, company.id, hr, "hr");
    const answer = await run(hr, DASHBOARD, { period });
    expect(answer.errors).toBeUndefined();
    const role = await owner.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: company.id, key: "hr" } }, include: { permissions: true } });
    const may = new Set(role.permissions.map((entry) => entry.permission));
    const dashboard = answer.data!.ownerDashboard;
    expect(dashboard.revenue === null).toBe(!may.has("payment.read"));
    expect(dashboard.activeOrders === null).toBe(!may.has("order.read"));
    expect(dashboard.newLeads === null).toBe(!may.has("lead.read"));
    expect(dashboard.unpaid === null).toBe(!may.has("invoice.read"));
    if (!may.has("invoice.read")) expect((await run(hr, "query($period: DateRange!) { ownerDashboard(period: $period) { topUnpaid { id } } }", { period })).data!.ownerDashboard.topUnpaid).toEqual([]);
    const weeks = (await run(hr, "query($period: DateRange!) { ownerDashboard(period: $period) { newLeadsChange weeks { revenue { amount } newLeads } } }", { period })).data!.ownerDashboard;
    expect(weeks.weeks.every((week: { revenue: unknown }) => (week.revenue === null) === !may.has("payment.read"))).toBe(true);
    expect(weeks.weeks.every((week: { newLeads: unknown }) => (week.newLeads === null) === !may.has("lead.read"))).toBe(true);
    const stages = (await run(hr, "query($period: DateRange!) { ownerDashboard(period: $period) { pipeline { count } } }", { period })).data!.ownerDashboard;
    expect(stages.pipeline === null).toBe(!may.has("lead.read"));
  });

  // Review of #469: the start page reads today's visits with its own operation, so the numbers must not read them again.
  it("read today's visits only when the operation asks for them", async () => {
    const VISIT_READ = /FROM "public"\."appointment"/;
    const without = await countQueries(() => run(founder, DASHBOARD, { period }));
    expect(without.count.statements.filter((text) => VISIT_READ.test(text))).toEqual([]);
    const asked = await countQueries(() => run(founder, "query($period: DateRange!) { ownerDashboard(period: $period) { today { id } } }", { period }));
    expect(asked.result.errors).toBeUndefined();
    expect(asked.count.statements.some((text) => VISIT_READ.test(text))).toBe(true);
  });

  // PILOT-F7.D2: the sparklines. Each week equals its list, read for the days of that week.
  it("give 8 weeks whose revenue and new leads equal the lists of each week", async () => {
    const WEEKS = "query($period: DateRange!) { ownerDashboard(period: $period) { newLeads newLeadsChange weeks { start revenue { amount currency } newLeads } } }";
    const answer = await run(founder, WEEKS, { period });
    expect(answer.errors).toBeUndefined();
    const { weeks } = answer.data!.ownerDashboard;
    expect(weeks.map((week: { start: string }) => week.start)).toEqual(weeksUpTo(period.to).map((week) => week.from));
    for (const [index, days] of weeksUpTo(period.to).entries()) {
      const range = periodOfDays(days, ZONE);
      const within = { from: range.from.toISOString(), to: range.to.toISOString() };
      const payments = (await run(founder, PAYMENTS, { status: ["SUCCEEDED", "PARTIALLY_REFUNDED", "DISPUTED"], period: within })).data!.payments;
      expect(BigInt(weeks[index].revenue.amount)).toBe(sum(payments.nodes));
      expect(weeks[index].newLeads).toBe((await run(founder, LEADS, { filter: { period: within } })).data!.leads.totalCount);
    }
    // The days of this month hold 12,500 and 2 leads; the weeks hold them too, as the month ends in the last week.
    expect(weeks.reduce((total: bigint, week: { revenue: { amount: string } }) => total + BigInt(week.revenue.amount), BigInt(0)) >= BigInt(12_500)).toBe(true);
  });

  it("give the change of new leads against the days right before", async () => {
    const range = periodOfDays(period, ZONE);
    const days = Math.round((range.to.getTime() - range.from.getTime()) / DAY_MS);
    const before = { from: new Date(range.from.getTime() - days * DAY_MS).toISOString(), to: range.from.toISOString() };
    const earlier = (await run(founder, LEADS, { filter: { period: before } })).data!.leads.totalCount;
    const answer = (await run(founder, "query($period: DateRange!) { ownerDashboard(period: $period) { newLeads newLeadsChange } }", { period })).data!.ownerDashboard;
    expect(answer.newLeadsChange).toBe(changeOf(BigInt(answer.newLeads), BigInt(earlier)));
  });

  // PILOT-F7.D6: leads by stage. Each count equals the leads page as a list of that stage, which leaves out disqualified.
  it("give the stages of the first pipeline in order, each equal to the leads list of the stage", async () => {
    const stages = await owner.pipelineStage.findMany({ where: { tenantId: company.id }, orderBy: { position: "asc" } });
    const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId: company.id } });
    const lead = (stageId: string, status: string) =>
      owner.lead.create({ data: { id: newId(), tenantId: company.id, sourceId: source.id, stageId, status, contactName: "Pia Pipeline", currency: "USD", createdAt: new Date(Date.now() - 400 * DAY_MS) } });
    await lead(stages[1].id, "contacted");
    await lead(stages[1].id, "disqualified");
    await giveCreated(company.id);
    const answer = await run(founder, "query($period: DateRange!) { ownerDashboard(period: $period) { pipeline { stage { id name } count } } }", { period });
    expect(answer.errors).toBeUndefined();
    const { pipeline } = answer.data!.ownerDashboard;
    expect(pipeline.map((row: { stage: { id: string } }) => row.stage.id)).toEqual(stages.map((stage) => stage.id));
    const pipelineId = stages[0].pipelineId;
    for (const row of pipeline) {
      const list = (await run(founder, LEADS, { filter: { pipelineId, status: BOARD_LEAD_STATUSES, stageId: row.stage.id } })).data!.leads;
      expect(row.count).toBe(list.totalCount);
    }
    expect(pipeline[1].count).toBe(1);
  });

  it("are refused without report.read", async () => {
    const specialist = await createLogin(owner, "Sam Specialist");
    await addMember(owner, company.id, specialist, "specialist");
    const answer = await run(specialist, DASHBOARD, { period });
    expect(answer.errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });

  // PILOT-F7.D25: the choice of a location offers only the locations of the person; the server refuses another one.
  it("are refused for a location outside the locations of the person", async () => {
    const manager = await createLogin(owner, "Mia Main");
    await addMember(owner, company.id, manager, "operations", { locationIds: [mainLocation] });
    const own = await run(manager, DASHBOARD, { period, locationId: mainLocation });
    expect(own.errors).toBeUndefined();
    const other = await run(manager, DASHBOARD, { period, locationId: otherLocation });
    expect(other.errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });

  it("refuse a period that ends before it starts or is longer than a year", async () => {
    for (const wrong of [{ from: "2026-12-10", to: "2026-12-09" }, { from: "2025-01-01", to: "2026-12-31" }]) {
      const answer = await run(founder, DASHBOARD, { period: wrong });
      expect(answer.errors?.[0].extensions?.code).toBe("VALIDATION");
    }
  });
});

// PILOT-F7.D16: the conversion of the last 30 days, leads created, quoted and won, each the count of its leads list.
describe("the conversion of the last 30 days", () => {
  const CONVERSION = "query($period: DateRange!) { ownerDashboard(period: $period) { conversion { from to leads quoted won } } }";
  const COUNT = "query($filter: LeadFilter) { leads(filter: $filter, first: 1) { totalCount } }";
  type Conversion = { from: string; to: string; leads: number; quoted: number | null; won: number };

  beforeAll(async () => {
    const tenantId = company.id;
    const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId } });
    const stage = await owner.pipelineStage.findFirstOrThrow({ where: { tenantId } });
    const customerId = (await owner.customer.findFirstOrThrow({ where: { tenantId } })).id;
    const lead = async (status: string, daysAgo: number) => {
      const id = newId();
      // A lost lead has a reason, and a won one its customer (the checks of the table).
      const ended = { lostReason: status === "lost" ? "price" : null, customerId: status === "won" ? customerId : null };
      await owner.lead.create({ data: { id, tenantId, sourceId: source.id, stageId: stage.id, status, ...ended, contactName: "Quinn Quoted", currency: "USD", createdAt: new Date(Date.now() - daysAgo * DAY_MS) } });
      return id;
    };
    const quote = (leadId: string, status: string, sentAt: Date | null) =>
      owner.quote.create({
        data: { id: newId(), tenantId, number: `Q-${newId().slice(-6)}`, leadId, customerId, locationId: mainLocation, status, validUntil: new Date(Date.now() + 30 * DAY_MS), subtotal: BigInt(100), taxTotal: BigInt(0), total: BigInt(100), currency: "USD", sentAt, createdByType: "member" },
      });
    // Sent and then declined still counts as quoted; a draft does not; a lead older than 30 days does not.
    await quote(await lead("lost", 2), "declined", new Date());
    await quote(await lead("qualified", 3), "draft", null);
    await quote(await lead("won", 4), "accepted", new Date());
    await quote(await lead("quoted", 40), "sent", new Date());
    await giveCreated(tenantId);
  });

  const conversion = async () => {
    const answer = await run(founder, CONVERSION, { period });
    expect(answer.errors).toBeUndefined();
    return answer.data!.ownerDashboard.conversion as Conversion;
  };
  const count = async (filter: Record<string, unknown>) => {
    const answer = await run(founder, COUNT, { filter });
    expect(answer.errors).toBeUndefined();
    return answer.data!.leads.totalCount as number;
  };

  it("gives the last 30 days, each count equal to its leads list", async () => {
    const result = await conversion();
    const today = dateInZone(new Date(), (await owner.tenant.findUniqueOrThrow({ where: { id: company.id } })).timeZone);
    expect(result.to).toBe(today);
    expect(result.from).toBe(addDays(today, -29));
    const range = periodOfDays({ from: result.from, to: result.to }, (await owner.tenant.findUniqueOrThrow({ where: { id: company.id } })).timeZone);
    const created = { from: range.from.toISOString(), to: range.to.toISOString() };
    expect(result.leads).toBe(await count({ period: created }));
    expect(result.quoted).toBe(await count({ period: created, quoted: true }));
    expect(result.won).toBe(await count({ period: created, status: ["WON"] }));
    expect(result.quoted).toBeGreaterThanOrEqual(2);
    expect(result.won).toBeGreaterThanOrEqual(1);
  });

  // Review of #542: a sent quote counts only in the range of quote.read of the person.
  it("counts only the quotes the person may read", async () => {
    const tenantId = company.id;
    const specialist = await createLogin(owner, "Rita Range");
    const { membershipId } = await addMember(owner, tenantId, specialist, "specialist");
    const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId } });
    const stage = await owner.pipelineStage.findFirstOrThrow({ where: { tenantId } });
    const customerId = (await owner.customer.findFirstOrThrow({ where: { tenantId } })).id;
    const leadId = newId();
    await owner.lead.create({ data: { id: leadId, tenantId, sourceId: source.id, stageId: stage.id, status: "quoted", ownerMembershipId: membershipId, contactName: "Rita Range Lead", currency: "USD" } });
    // The quote of another member: outside the range "own" of the specialist.
    await owner.quote.create({
      data: { id: newId(), tenantId, number: "Q-RANGE", leadId, customerId, locationId: mainLocation, status: "sent", validUntil: new Date(Date.now() + 30 * DAY_MS), subtotal: BigInt(100), taxTotal: BigInt(0), total: BigInt(100), currency: "USD", sentAt: new Date(), createdByType: "system" },
    });
    await giveCreated(tenantId);
    const quotedFor = async (login: TestLogin) => (await run(login, COUNT, { filter: { quoted: true, search: "Rita Range Lead" } })).data!.leads.totalCount;
    expect(await quotedFor(founder)).toBe(1);
    expect(await quotedFor(specialist)).toBe(0);
  });

  it("counts a lead as quoted only once a quote was sent", async () => {
    const quoted = await owner.lead.findMany({ where: { tenantId: company.id, contactName: "Quinn Quoted", quotes: { some: { sentAt: { not: null } } } }, select: { id: true } });
    expect(quoted).toHaveLength(3);
    expect(await count({ quoted: true, search: "Quinn Quoted" })).toBe(3);
  });
});

// PILOT-F7.D17: cash expected this week, a bar per day, each the open balance due that day as the invoices list shows it.
describe("the cash expected this week", () => {
  const CASH = "query($period: DateRange!, $locationId: ID) { ownerDashboard(period: $period, locationId: $locationId) { cashWeek { date amount { amount currency } } } }";
  const DUE = "query($due: DateRange, $locationId: ID) { invoices(status: [OPEN, PARTIALLY_PAID], due: $due, locationId: $locationId, first: 100) { nodes { id balance { amount } } totalCount } }";
  let week: { from: string; to: string };
  let lateMonday: string;

  beforeAll(async () => {
    const tenantId = company.id;
    // The week of the location North, in its zone, Monday to Sunday.
    const today = dateInZone(new Date(), ZONE);
    const monday = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
    week = { from: monday, to: addDays(monday, 6) };
    const orderId = newId();
    await owner.salesOrder.create({
      data: { id: orderId, tenantId, number: "SO-CASH", customerId: (await owner.customer.findFirstOrThrow({ where: { tenantId } })).id, locationId: otherLocation, status: "completed", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member" },
    });
    const invoice = async (number: string, balance: number, dueAt: Date, status = "open") => {
      const id = newId();
      const order = await owner.salesOrder.findUniqueOrThrow({ where: { id: orderId } });
      await owner.invoice.create({
        data: { id, tenantId, number, customerId: order.customerId, orderId, kind: "standalone", status, issuedAt: new Date(Date.now() - 20 * DAY_MS), dueAt, subtotal: BigInt(balance), taxTotal: BigInt(0), total: BigInt(balance), balance: BigInt(balance), currency: "USD" },
      });
      return id;
    };
    // Due at 23:30 on Monday in Chicago, which is Tuesday in UTC: it belongs to Monday.
    lateMonday = await invoice("INV-CASH-1", 7_000, zonedToUtcOrThrow(monday, "23:30", ZONE));
    await invoice("INV-CASH-2", 1_500, zonedToUtcOrThrow(addDays(monday, 4), "12:00", ZONE), "partially_paid");
    await invoice("INV-CASH-3", 900, zonedToUtcOrThrow(addDays(monday, 7), "00:30", ZONE));
    await invoice("INV-CASH-4", 400, zonedToUtcOrThrow(addDays(monday, 2), "09:00", ZONE), "paid");
    await giveCreated(tenantId);
  });

  const cash = async (locationId: string | null) => {
    const answer = await run(founder, CASH, { period, locationId });
    expect(answer.errors).toBeUndefined();
    return answer.data!.ownerDashboard.cashWeek as { date: string; amount: { amount: string } }[];
  };
  const listSum = async (due: { from: string; to: string }, locationId: string | null) => {
    const answer = await run(founder, DUE, { due, locationId });
    expect(answer.errors).toBeUndefined();
    return answer.data!.invoices as { nodes: { id: string; balance: { amount: string } }[] };
  };

  it("gives seven days from Monday that add up to the list of invoices due this week", async () => {
    const days = await cash(otherLocation);
    expect(days.map((day) => day.date)).toEqual(Array.from({ length: 7 }, (_, index) => addDays(week.from, index)));
    const total = days.reduce((sum, day) => sum + BigInt(day.amount.amount), BigInt(0));
    expect(total).toBe(BigInt(sum((await listSum(week, otherLocation)).nodes)));
    expect(total).toBe(BigInt(8_500));
    for (const day of days) expect(BigInt(day.amount.amount)).toBe(BigInt(sum((await listSum({ from: day.date, to: day.date }, otherLocation)).nodes)));
  });

  it("puts an invoice due at 23:30 local time on its local day", async () => {
    const days = await cash(otherLocation);
    expect(days[0].amount.amount).toBe("7000");
    expect((await listSum({ from: week.from, to: week.from }, otherLocation)).nodes.map((node) => node.id)).toContain(lateMonday);
    expect((await listSum({ from: addDays(week.from, 1), to: addDays(week.from, 1) }, otherLocation)).nodes.map((node) => node.id)).not.toContain(lateMonday);
  });

  it("refuses a range of due days that ends before it starts", async () => {
    const answer = await run(founder, DUE, { due: { from: week.to, to: week.from }, locationId: null });
    expect(answer.errors?.[0].extensions?.code).toBe("VALIDATION");
  });

  it("is null without invoice.read", async () => {
    const hr = await createLogin(owner, "Hana HR");
    await addMember(owner, company.id, hr, "hr");
    // HR has report.read and not invoice.read (docs/api/permissions.md).
    const answer = await run(hr, CASH, { period, locationId: null });
    expect(answer.errors).toBeUndefined();
    expect(answer.data?.ownerDashboard.cashWeek).toBeNull();
  });
});

// PILOT-F7.D10: the block Activity, the newest changes of status the person may read.
describe("the recent activity of the dashboard", () => {
  const ACTIVITY = "query($period: DateRange!, $locationId: ID, $first: Int) { ownerDashboard(period: $period, locationId: $locationId) { recentActivity(first: $first) { title subject { type label } } } }";
  type Entry = { title: string; subject: { type: string; label: string } };
  /** The number of the invoice issued below. Other tests of the file make open invoices too, so it is not always INV-1. */
  let issuedNumber = "";
  const activity = async (login: TestLogin, variables: Record<string, unknown> = {}) => {
    const answer = await run(login, ACTIVITY, { period, ...variables });
    expect(answer.errors).toBeUndefined();
    return answer.data!.ownerDashboard.recentActivity as Entry[];
  };

  beforeAll(async () => {
    const tenantId = company.id;
    const held = await owner.salesOrder.findFirstOrThrow({ where: { tenantId, status: "on_hold" } });
    const open = await owner.invoice.findFirstOrThrow({ where: { tenantId, status: "open" } });
    issuedNumber = String(open.number);
    const paid = await owner.payment.findFirstOrThrow({ where: { tenantId, status: "succeeded", amount: BigInt(10_000) } });
    const lead = await owner.lead.findFirstOrThrow({ where: { tenantId } });
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
    const change = (entityType: string, entityId: string, event: string, fromState: string | null, toState: string, minutesAgo: number) =>
      owner.stateTransition.create({ data: { id: newId(), tenantId, entityType, entityId, event, fromState, toState, actorType: "system", eventId: newId(), occurredAt: at(minutesAgo) } });
    // Newest first: the order (other location), the payment, the invoice issued, the lead; the draft is not shown.
    await change("sales_order", held.id, "put_on_hold", "in_progress", "on_hold", 1);
    await change("payment", paid.id, "recorded_offline", "pending", "succeeded", 2);
    await change("invoice", open.id, "issued", "draft", "open", 3);
    // The draft of the invoice: its `created` entry, moved to 4 minutes ago.
    await owner.stateTransition.updateMany({ where: { tenantId, entityType: "invoice", entityId: open.id, event: CREATED_EVENT }, data: { occurredAt: at(4) } });
    await change("lead", lead.id, "contact_made", "new", "contacted", 5);
  });

  it("lists the newest changes first, worded as on the timeline, without the drafts of invoices", async () => {
    // The four newest; the `created` entries of the records made above are older.
    const entries = await activity(founder, { first: 4 });
    expect(entries.map((entry) => entry.subject.type)).toEqual(["SALES_ORDER", "PAYMENT", "INVOICE", "LEAD"]);
    expect(entries[2].title).toBe(`Invoice ${issuedNumber} issued`);
    expect(entries[1].title).toBe("Payment of $100.00 received");
    expect(entries[0].title).toMatch(/^Order SO-\d+: /);
  });

  it("follows the location of the dashboard and the number asked", async () => {
    const held = await owner.salesOrder.findFirstOrThrow({ where: { tenantId: company.id, status: "on_hold" } });
    expect((await activity(founder)).some((entry) => entry.title.includes(`${held.number}:`))).toBe(true);
    expect((await activity(founder, { locationId: mainLocation })).some((entry) => entry.title.includes(`${held.number}:`))).toBe(false);
    expect(await activity(founder, { first: 2 })).toHaveLength(2);
  });

  it("leaves out the kinds the person may not read", async () => {
    const hr = await createLogin(owner, "Hal HR");
    await addMember(owner, company.id, hr, "hr");
    const role = await owner.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: company.id, key: "hr" } }, include: { permissions: true } });
    const may = new Set(role.permissions.map((entry) => entry.permission));
    const types = (await activity(hr)).map((entry) => entry.subject.type);
    const READS: Record<string, string> = { SALES_ORDER: "order.read", PAYMENT: "payment.read", INVOICE: "invoice.read", LEAD: "lead.read" };
    for (const [type, permission] of Object.entries(READS)) expect(types.includes(type)).toBe(may.has("history.read") && may.has(permission));
  });
});

describe("the change of revenue", () => {
  it("is a fraction of the period before, and null without revenue before", () => {
    expect(changeOf(BigInt(12_500), BigInt(10_000))).toBe("0.2500");
    expect(changeOf(BigInt(5_000), BigInt(10_000))).toBe("-0.5000");
    expect(changeOf(BigInt(10_000), BigInt(10_000))).toBe("0.0000");
    expect(changeOf(BigInt(10_000), BigInt(0))).toBeNull();
  });
});

// PILOT-F7.D24: the block Orders, a bar per status, each the count of the orders list it opens, in a company of its own
// so the numbers above keep their orders.
describe("the orders by status of the dashboard", () => {
  const STATUSES = "query($period: DateRange!, $locationId: ID) { ownerDashboard(period: $period, locationId: $locationId) { orderStatuses { status count waiting completedFrom completedTo } } }";
  type Bar = { status: string; count: number; waiting: number; completedFrom: string | null; completedTo: string | null };
  let shop: { id: string; slug: string };
  let boss: TestLogin;
  let here: string;
  let there: string;
  const inShop = (login: TestLogin, query: string, variables: Record<string, unknown> = {}) => staff(shop.slug, login.cookie, query, variables);
  const bars = async (locationId: string | null = null) => {
    const answer = await inShop(boss, STATUSES, { period, locationId });
    expect(answer.errors).toBeUndefined();
    return answer.data!.ownerDashboard.orderStatuses as Bar[];
  };

  beforeAll(async () => {
    boss = await createLogin(owner, "Olga Orders");
    shop = await createStaffCompany(owner, boss);
    const tenantId = shop.id;
    here = (await owner.location.findFirstOrThrow({ where: { tenantId } })).id;
    there = newId();
    await owner.location.create({ data: { id: there, tenantId, name: "South", timeZone: ZONE, businessHours: { weekly: {}, exceptions: [] } } });
    await owner.tenant.update({ where: { id: tenantId }, data: { timeZone: ZONE } });
    const customerId = newId();
    await owner.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName: "Olive Order" } });
    let number = 0;
    const order = async (status: string, locationId: string, fields: { completedAt?: Date; heldDaysAgo?: number } = {}) => {
      const id = newId();
      number += 1;
      await owner.salesOrder.create({
        data: {
          id, tenantId, number: `SO-${number}`, customerId, locationId, status, holdReason: status === "on_hold" ? "parts" : null, completedAt: fields.completedAt ?? null,
          subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member",
        },
      });
      await owner.stateTransition.create({ data: { id: newId(), tenantId, entityType: "sales_order", entityId: id, event: CREATED_EVENT, toState: "requested", actorType: "system", eventId: newId(), occurredAt: LONG_AGO } });
      if (fields.heldDaysAgo !== undefined) {
        const occurredAt = new Date(Date.now() - fields.heldDaysAgo * DAY_MS);
        await owner.stateTransition.create({ data: { id: newId(), tenantId, entityType: "sales_order", entityId: id, event: "hold_placed", fromState: "confirmed", toState: "on_hold", actorType: "system", eventId: newId(), occurredAt } });
      }
    };
    await order("requested", here);
    await order("requested", there);
    await order("confirmed", here);
    await order("in_progress", there);
    // Held 5 days: waiting; held 1 day: not yet.
    await order("on_hold", here, { heldDaysAgo: 5 });
    await order("on_hold", there, { heldDaysAgo: 1 });
    // Completed now: this week; completed 8 days ago: an earlier week, not counted.
    await order("completed", here, { completedAt: new Date() });
    await order("completed", here, { completedAt: new Date(Date.now() - 8 * DAY_MS) });
    await order("cancelled", here);
  });

  for (const which of ["all", "one"] as const) {
    it(`equal the orders list of each status, ${which === "all" ? "for all locations" : "for one location"}`, async () => {
      const locationId = which === "one" ? here : null;
      const answer = await bars(locationId);
      expect(answer.map((bar) => bar.status)).toEqual([...ORDER_STATUS_BARS]);
      for (const bar of answer) {
        const completedIn = bar.completedFrom ? { from: bar.completedFrom, to: bar.completedTo } : null;
        const list = (await inShop(boss, ORDERS, { filter: { status: [bar.status], locationId, completedIn } })).data!.orders;
        expect(bar.count, bar.status).toBe(list.totalCount);
        expect(bar.count, bar.status).toBe(list.nodes.length);
      }
    });
  }

  it("count completed orders of this week only, and mark the orders on hold for more than 3 days as waiting", async () => {
    const all = await bars();
    expect(all.map((bar) => [bar.status, bar.count, bar.waiting])).toEqual([
      ["REQUESTED", 2, 0],
      ["CONFIRMED", 1, 0],
      ["IN_PROGRESS", 1, 0],
      ["ON_HOLD", 2, 1],
      ["COMPLETED", 1, 0],
    ]);
    const week = periodOfDays(weekOf(dateInZone(new Date(), ZONE)), ZONE);
    expect(all.at(-1)).toMatchObject({ completedFrom: week.from.toISOString(), completedTo: week.to.toISOString() });
    expect(all.slice(0, -1).every((bar) => bar.completedFrom === null && bar.completedTo === null)).toBe(true);
    const south = await bars(there);
    expect(south.map((bar) => [bar.count, bar.waiting])).toEqual([[1, 0], [0, 0], [1, 0], [1, 0], [0, 0]]);
  });

  it("are null without order.read", async () => {
    const hr = await createLogin(owner, "Hugo HR");
    await addMember(owner, shop.id, hr, "hr");
    const role = await owner.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: shop.id, key: "hr" } }, include: { permissions: true } });
    const answer = await inShop(hr, STATUSES, { period });
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.ownerDashboard.orderStatuses === null).toBe(!role.permissions.some((entry) => entry.permission === "order.read"));
  });
});

describe("the weeks of the sparklines", () => {
  it("give the week of a day, Monday to Sunday", () => {
    expect(weekOf("2026-12-20")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(weekOf("2026-12-14")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(weekOf("2026-12-16")).toEqual({ from: "2026-12-14", to: "2026-12-20" });
  });


  it("are the 8 weeks from Monday up to the last day, the last one cut at that day", () => {
    const sunday = weeksUpTo("2026-12-20");
    expect(sunday).toHaveLength(DASHBOARD_WEEKS);
    expect(sunday[0]).toEqual({ from: "2026-10-26", to: "2026-11-01" });
    expect(sunday.at(-1)).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(weeksUpTo("2026-12-16").at(-1)).toEqual({ from: "2026-12-14", to: "2026-12-16" });
    expect(weeksUpTo("2026-12-14").at(-1)).toEqual({ from: "2026-12-14", to: "2026-12-14" });
  });
});
