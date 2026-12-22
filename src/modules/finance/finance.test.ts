import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { executeCommand, type Command } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { middayZone } from "../../../test/midday-zone";
import { addMember, contextOf, createLogin, createStaffCompany, staff, type Answer, type TestLogin } from "../../../test/staff";
import { countQueries } from "../../../test/count-queries";
import { recordOfflinePayment, returnPayment } from "./commands";

// MVP-B8, invoices and recorded payments, through the staff GraphQL endpoint as the pages use it.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
/** $140.00 for the service; the test company has no tax rate, so totals have no tax. */
const PRICE = 14_000;
/**
 * Tests that start many commands at once. The commands wait in turn, as for the one invoice number of a company, so a
 * test that takes 4 seconds alone took over 30 when the whole suite ran beside it. The same holds for the rounds of
 * payments at the same time that show no deadlock: 10 rounds of 8 commands took 4 seconds alone and over 30 in the suite.
 */
const CONCURRENT_TEST_MS = 120_000;

const INVOICE = "id version number kind status total { amount } balance { amount } issuedAt dueAt isOverdue allowedEvents lines { orderLineId description quantity total { amount } } order { id status } payments { id status }";
const PAYMENT = "id status method amount { amount } unallocated { amount } allocations { invoice { id status balance { amount } } amount { amount } } order { id status balance { amount } } note";
const ORDER_CREATE = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id lines { id } } errors { code reason } } }";
const ORDER = `query($id: ID!) { order(id: $id) { id status balance { amount } lines { id isBilled } invoices { ${INVOICE} } payments { id } } }`;
const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason } } }";
const ORDER_CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason } } }";
const START = "mutation($id: ID!, $occurredAt: DateTime!) { appointmentStart(id: $id, occurredAt: $occurredAt) { errors { code reason } } }";
const FINISH = "mutation($id: ID!, $occurredAt: DateTime!) { appointmentFinish(id: $id, occurredAt: $occurredAt) { errors { code reason } } }";
const SAVE = `mutation($id: ID, $input: InvoiceInput!, $version: Int) { invoiceSave(id: $id, input: $input, version: $version) { invoice { ${INVOICE} } errors { code reason field } } }`;
const ISSUE = `mutation($id: ID!) { invoiceIssue(id: $id) { invoice { ${INVOICE} } errors { code reason } } }`;
const DISCARD = `mutation($id: ID!) { invoiceDiscard(id: $id) { invoice { ${INVOICE} } errors { code reason } } }`;
const VOID = `mutation($id: ID!, $reason: String!) { invoiceVoid(id: $id, reason: $reason) { invoice { ${INVOICE} } errors { code reason } } }`;
const RECORD = `mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { ${PAYMENT} } errors { code reason field } } }`;
const RETURNED = `mutation($id: ID!, $reason: String!) { paymentReturned(id: $id, reason: $reason) { payment { ${PAYMENT} } errors { code reason } } }`;
const INVOICES = `query($status: [InvoiceStatus!]) { invoices(status: $status) { nodes { id number } totalCount } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let serviceId: string;
let customerId: string;
/** The time zone of the company. */
let zone: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const strip = (errors: { code: string; reason?: string | null }[]) => errors.map(({ code, reason }) => ({ code, reason: reason ?? null }));

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Fiona Finance");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  // Visits start a minute from now and last an hour; at midday they stay within the opening hours of one day.
  zone = middayZone();
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: zone } });
  await owner.location.update({ where: { id: locationId }, data: { timeZone: zone, address: ADDRESS, businessHours: { weekly, exceptions: [] } } });
  const service = await run("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } } }", {
    input: { kind: "SERVICE", name: "Boiler service", unit: "visit", durationMinutes: 60, price: usd(PRICE) },
  });
  serviceId = service.data!.catalogItemSave.catalogItem.id;
  customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Paula Payer" } })).data!
    .customerSave.customer.id;
});

/** An order with lines of the service at these prices, with a confirmed visit that has started now. */
async function startedOrder(prices: number[] = [PRICE], worker?: string) {
  const created = await run(ORDER_CREATE, {
    input: { customerId, locationId, lines: prices.map((price) => ({ catalogItemId: serviceId, quantity: "1", unitPrice: usd(price), fulfilment: "APPOINTMENT" })) },
  });
  expect(created.data!.orderCreate.errors).toEqual([]);
  const orderId = created.data!.orderCreate.salesOrder.id as string;
  const employeeId = worker ?? newId();
  if (!worker) await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: `Worker ${employeeId.slice(-4)}` } });
  const startsAt = new Date(Date.now() + MINUTE_MS);
  const held = await run(HOLD, { input: { kind: "ON_PREMISES", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS).toISOString(), locationId, employeeIds: [employeeId], orderId } });
  expect(held.data!.appointmentHold.errors).toEqual([]);
  const visitId = held.data!.appointmentHold.appointment.id as string;
  expect((await run(ORDER_CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([]);
  expect((await run(START, { id: visitId, occurredAt: new Date().toISOString() })).data!.appointmentStart.errors).toEqual([]);
  return { orderId, visitId, lineIds: (created.data!.orderCreate.salesOrder.lines as { id: string }[]).map((line) => line.id) };
}

async function finish(visitId: string) {
  expect((await run(FINISH, { id: visitId, occurredAt: new Date().toISOString() })).data!.appointmentFinish.errors).toEqual([]);
}

async function order(orderId: string) {
  return (await run(ORDER, { id: orderId })).data!.order;
}

/** A completed order and its draft invoice. */
async function completedOrder(prices: number[] = [PRICE], worker?: string) {
  const started = await startedOrder(prices, worker);
  await finish(started.visitId);
  const shown = await order(started.orderId);
  return { ...started, invoiceId: shown.invoices[0]?.id as string, shown };
}

async function issue(invoiceId: string) {
  const answer = await run(ISSUE, { id: invoiceId });
  expect(answer.data!.invoiceIssue.errors).toEqual([]);
  return answer.data!.invoiceIssue.invoice;
}

async function pay(amount: number, allocations: { invoiceId: string; amount: number }[], extra: Record<string, unknown> = {}) {
  const answer = await run(RECORD, {
    input: { customerId, method: "CASH", amount: usd(amount), allocations: allocations.map((entry) => ({ invoiceId: entry.invoiceId, amount: usd(entry.amount) })), ...extra },
  });
  return answer.data!.paymentRecordOffline as { payment: Answer["data"] | null; errors: { code: string; reason: string | null; field: string[] | null }[] };
}

describe("invoices of an order", () => {
  it("are drafted when the order is completed, with the lines that are not billed", async () => {
    const { shown, lineIds } = await completedOrder([PRICE, 5_000]);
    expect(shown.status).toBe("COMPLETED");
    expect(shown.invoices).toHaveLength(1);
    const [draft] = shown.invoices;
    expect(draft).toMatchObject({ kind: "FINAL", status: "DRAFT", number: null, total: { amount: "19000" }, balance: { amount: "19000" } });
    expect(draft.lines.map((line: { orderLineId: string }) => line.orderLineId)).toEqual(lineIds);
    expect(shown.lines.every((line: { isBilled: boolean }) => line.isBilled)).toBe(true);
  });

  it("are not made for an order with a total of zero, which is closed at once", async () => {
    const { shown } = await completedOrder([0]);
    expect(shown.invoices).toEqual([]);
    expect(shown.status).toBe("CLOSED");
  });

  it("are issued with the next number, a due date 14 days later at the end of the day, and then cannot change", async () => {
    const { invoiceId, orderId } = await completedOrder();
    const issued = await issue(invoiceId);
    expect(issued.status).toBe("OPEN");
    expect(issued.number).toMatch(/^INV-\d+$/);
    // Due on the 14th day after the issue, at 23:59:59.999 in the zone of the company.
    const due = new Date(issued.dueAt);
    const daysLater = Math.round((due.getTime() - Date.parse(issued.issuedAt)) / 86_400_000);
    expect([14, 15]).toContain(daysLater);
    expect(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(due)).toBe("23:59:59");

    // MVP-B8, done when 3: an issued invoice cannot be changed through any operation.
    const save = await run(SAVE, { id: invoiceId, input: { customerId, orderId, kind: "FINAL", lines: [{ description: "Other", quantity: "1", unitPrice: usd(1) }] } });
    expect(strip(save.data!.invoiceSave.errors)).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
    expect(strip((await run(DISCARD, { id: invoiceId })).data!.invoiceDiscard.errors)).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
    expect(strip((await run(ISSUE, { id: invoiceId })).data!.invoiceIssue.errors)).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
    const after = (await run(`query($id: ID!) { invoice(id: $id) { ${INVOICE} } }`, { id: invoiceId })).data!.invoice;
    expect({ ...after, isOverdue: undefined }).toEqual({ ...issued, isOverdue: undefined, version: after.version });
    expect(after.lines).toEqual(issued.lines);
  });

  it("refuse a line that is already billed, and a line of another order", async () => {
    const first = await completedOrder();
    const other = await completedOrder();
    const save = await run(SAVE, {
      input: {
        customerId,
        orderId: first.orderId,
        kind: "FINAL",
        lines: [
          { orderLineId: first.lineIds[0], quantity: "1" },
          { orderLineId: other.lineIds[0], quantity: "1" },
        ],
      },
    });
    expect(save.data!.invoiceSave.errors.map((error: { reason: string; field: string[] }) => [error.reason, error.field.join(".")])).toEqual([
      ["taken", "input.lines.0.orderLineId"],
      ["invalid", "input.lines.1.orderLineId"],
    ]);
  });

  it("open a line again when it is taken off a draft, and the order is not closed", async () => {
    const { invoiceId, orderId, lineIds } = await completedOrder([PRICE, 5_000]);
    const save = await run(SAVE, { id: invoiceId, input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId: lineIds[0], quantity: "1" }] } });
    expect(save.data!.invoiceSave.errors).toEqual([]);
    await issue(invoiceId);
    expect((await pay(PRICE, [{ invoiceId, amount: PRICE }])).errors).toEqual([]);
    const shown = await order(orderId);
    expect(shown.lines.map((line: { isBilled: boolean }) => line.isBilled)).toEqual([true, false]);
    expect(shown.invoices[0].status).toBe("PAID");
    expect(shown.status).toBe("COMPLETED");
  });

  // #235, owner's decision 2026-12-19: an order is billed from its page before its visit is finished.
  it("are made by hand from an order before its visit is finished, and the draft at completion takes only the rest", async () => {
    const { orderId, visitId, lineIds } = await startedOrder([PRICE, 5_000]);
    const save = await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId: lineIds[0], quantity: "1" }] } });
    expect(save.data!.invoiceSave.errors).toEqual([]);
    const early = save.data!.invoiceSave.invoice;
    expect(early).toMatchObject({ status: "DRAFT", total: { amount: String(PRICE) }, order: { id: orderId, status: "IN_PROGRESS" } });
    await finish(visitId);
    const shown = await order(orderId);
    expect(shown.invoices).toHaveLength(2);
    const later = shown.invoices.find((invoice: { id: string }) => invoice.id !== early.id);
    expect(later.lines.map((line: { orderLineId: string }) => line.orderLineId)).toEqual([lineIds[1]]);
  });

  it("make no empty draft at completion when every line is billed already, and the order closes once paid", async () => {
    const { orderId, visitId, lineIds } = await startedOrder();
    const save = await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId: lineIds[0], quantity: "1" }] } });
    const invoiceId = save.data!.invoiceSave.invoice.id as string;
    await issue(invoiceId);
    expect((await pay(PRICE, [{ invoiceId, amount: PRICE }])).errors).toEqual([]);
    expect((await order(orderId)).status).toBe("IN_PROGRESS");
    await finish(visitId);
    const shown = await order(orderId);
    expect(shown.invoices.map((invoice: { id: string }) => invoice.id)).toEqual([invoiceId]);
    expect(shown.status).toBe("CLOSED");
  });

  it("refuse an order that is not confirmed yet", async () => {
    const created = await run(ORDER_CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", unitPrice: usd(PRICE), fulfilment: "APPOINTMENT" }] } });
    const { id: orderId, lines } = created.data!.orderCreate.salesOrder;
    expect((await order(orderId)).status).toBe("REQUESTED");
    const save = await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId: lines[0].id, quantity: "1" }] } });
    expect(save.data!.invoiceSave.errors.map((error: { reason: string; field: string[] }) => [error.reason, error.field.join(".")])).toEqual([["invalid", "input.orderId"]]);
  });

  it("are made by hand for a customer alone, with free text at the tax rate of the company", async () => {
    const save = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Call-out fee", quantity: "2", unitPrice: usd(2_500) }] } });
    expect(save.data!.invoiceSave.errors).toEqual([]);
    const invoice = save.data!.invoiceSave.invoice;
    expect(invoice).toMatchObject({ kind: "STANDALONE", status: "DRAFT", total: { amount: "5000" }, order: null });
    expect(save.data!.invoiceSave.invoice.lines[0]).toMatchObject({ orderLineId: null, description: "Call-out fee", quantity: "2" });
    const issued = await issue(invoice.id);
    expect(issued.status).toBe("OPEN");
  });

  it("refuse a due date in the past, when made and when a draft changes", async () => {
    const lines = [{ description: "Call-out fee", quantity: "1", unitPrice: usd(2_500) }];
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const made = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines, dueAt: yesterday } });
    expect(made.data!.invoiceSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "dueAt"] }]);
    const draft = (await run(SAVE, { input: { customerId, kind: "STANDALONE", lines } })).data!.invoiceSave.invoice;
    const changed = await run(SAVE, { id: draft.id, input: { customerId, kind: "STANDALONE", lines, dueAt: yesterday } });
    expect(changed.data!.invoiceSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "dueAt"] }]);
  });

  it("keep a due date that passed while the draft waited, so its lines can still change", async () => {
    const lines = [{ description: "Call-out fee", quantity: "1", unitPrice: usd(2_500) }];
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const draft = (await run(SAVE, { input: { customerId, kind: "STANDALONE", lines, dueAt: tomorrow } })).data!.invoiceSave.invoice;
    // Two days later the date has passed; the form sends it back unchanged with another line.
    const passed = new Date(Date.now() - 86_400_000);
    await owner.invoice.update({ where: { id: draft.id }, data: { dueAt: passed } });
    const edited = await run(SAVE, { id: draft.id, input: { customerId, kind: "STANDALONE", lines: [...lines, { description: "Parts", quantity: "1", unitPrice: usd(900) }], dueAt: passed.toISOString() } });
    expect(edited.data!.invoiceSave.errors).toEqual([]);
  });

  // #118, decided by team in owner's absence: issuing never makes an invoice overdue at once.
  it("are issued with the default due date when the date of the draft has passed", async () => {
    const lines = [{ description: "Call-out fee", quantity: "1", unitPrice: usd(2_500) }];
    const tomorrow = new Date(Date.now() + DAY_MS).toISOString();
    const draft = (await run(SAVE, { input: { customerId, kind: "STANDALONE", lines, dueAt: tomorrow } })).data!.invoiceSave.invoice;
    await owner.invoice.update({ where: { id: draft.id }, data: { dueAt: new Date(Date.now() - DAY_MS) } });
    const issued = await issue(draft.id);
    expect(issued.isOverdue).toBe(false);
    expect(new Date(issued.dueAt).getTime()).toBeGreaterThan(Date.now() + 13 * DAY_MS);
  });

  // #118, decided by team in owner's absence: a draft of a cancelled order stays a draft; it can only be thrown away.
  it("are not issued for a cancelled order", async () => {
    const created = await run(ORDER_CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", unitPrice: usd(PRICE), fulfilment: "APPOINTMENT" }] } });
    const { id: orderId, lines } = created.data!.orderCreate.salesOrder;
    const employeeId = newId();
    await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: `Worker ${employeeId.slice(-4)}` } });
    const startsAt = new Date(Date.now() + MINUTE_MS);
    await run(HOLD, { input: { kind: "ON_PREMISES", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS).toISOString(), locationId, employeeIds: [employeeId], orderId } });
    expect((await run(ORDER_CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([]);
    const draft = (await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId: lines[0].id, quantity: "1" }] } })).data!.invoiceSave.invoice;
    const cancelled = await run("mutation($id: ID!, $reason: String!) { orderCancel(id: $id, reason: $reason) { errors { code reason } } }", { id: orderId, reason: "The customer moved." });
    expect(cancelled.data!.orderCancel.errors).toEqual([]);
    expect(strip((await run(ISSUE, { id: draft.id })).data!.invoiceIssue.errors)).toEqual([{ code: "GUARD_FAILED", reason: "order_cancelled" }]);
    expect((await run(DISCARD, { id: draft.id })).data!.invoiceDiscard.errors).toEqual([]);
  });

  it("unpaid keep their customer from being archived", async () => {
    const owing = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Owen Owing" } })).data!.customerSave.customer.id;
    const lines = [{ description: "Call-out fee", quantity: "1", unitPrice: usd(2_500) }];
    const invoice = (await run(SAVE, { input: { customerId: owing, kind: "STANDALONE", lines } })).data!.invoiceSave.invoice;
    await issue(invoice.id);
    const archive = await run("mutation($id: ID!) { customerArchive(id: $id) { errors { code reason } } }", { id: owing });
    expect(archive.data!.customerArchive.errors).toEqual([{ code: "GUARD_FAILED", reason: "customer_in_use" }]);
  });

  it("in draft keep their customer from being archived too, so a draft is never issued to an archived customer", async () => {
    const drafted = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Dora Draft" } })).data!.customerSave.customer.id;
    const lines = [{ description: "Call-out fee", quantity: "1", unitPrice: usd(2_500) }];
    expect((await run(SAVE, { input: { customerId: drafted, kind: "STANDALONE", lines } })).data!.invoiceSave.errors).toEqual([]);
    const archive = await run("mutation($id: ID!) { customerArchive(id: $id) { errors { code reason } } }", { id: drafted });
    expect(archive.data!.customerArchive.errors).toEqual([{ code: "GUARD_FAILED", reason: "customer_in_use" }]);
  });

  it("need a total above zero and an address of the location to be issued", async () => {
    const zero = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Free check", quantity: "1", unitPrice: usd(0) }] } });
    expect(strip((await run(ISSUE, { id: zero.data!.invoiceSave.invoice.id })).data!.invoiceIssue.errors)).toEqual([{ code: "GUARD_FAILED", reason: "total_not_positive" }]);

    await owner.location.update({ where: { id: locationId }, data: { address: Prisma.DbNull } });
    try {
      const draft = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Fee", quantity: "1", unitPrice: usd(100) }] } });
      const answer = await run(ISSUE, { id: draft.data!.invoiceSave.invoice.id });
      expect(strip(answer.data!.invoiceIssue.errors)).toEqual([{ code: "GUARD_FAILED", reason: "address_missing" }]);
      expect(answer.data!.invoiceIssue.invoice).toMatchObject({ status: "DRAFT", number: null });
    } finally {
      await owner.location.update({ where: { id: locationId }, data: { address: ADDRESS } });
    }
  });

  // MVP-B8, done when 1.
  it("issued 50 at the same time have 50 numbers without a gap", { timeout: CONCURRENT_TEST_MS }, async () => {
    const drafts: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const save = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: `Fee ${index}`, quantity: "1", unitPrice: usd(100) }] } });
      drafts.push(save.data!.invoiceSave.invoice.id);
    }
    const before = (await owner.invoice.count({ where: { tenantId: company.id, number: { not: null } } })) as number;
    const answers = await Promise.all(drafts.map((id) => run(ISSUE, { id })));
    expect(answers.every((answer) => answer.data!.invoiceIssue.errors.length === 0)).toBe(true);
    const numbers = answers.map((answer) => Number(answer.data!.invoiceIssue.invoice.number.slice("INV-".length))).sort((a, b) => a - b);
    const all = (await owner.invoice.findMany({ where: { tenantId: company.id, number: { not: null } }, select: { number: true } })).map((row) => Number(row.number!.slice(4)));
    expect(new Set(numbers).size).toBe(50);
    expect(numbers.at(-1)! - numbers[0]).toBe(49);
    expect(Math.max(...all)).toBe(all.length);
    expect(all.length).toBe(before + 50);
  });
});

// The money of an invoice as the page and the PDF show it: subtotal, discounts, tax of each rate, total, paid and
// balance, from the API (#357).
describe("the totals of an invoice", () => {
  const TOTALS = `query($id: ID!) { invoice(id: $id) { status subtotal { amount } discount { amount } tax { amount } taxes { rate amount { amount } } total { amount } paid { amount } balance { amount } } }`;
  const totals = async (id: string) => (await run(TOTALS, { id })).data!.invoice;

  it("show the discounts, the tax of each rate, what was paid and what is left", async () => {
    const save = await run(SAVE, {
      input: {
        customerId,
        kind: "STANDALONE",
        lines: [
          { description: "Filter", quantity: "2", unitPrice: usd(2_500), discount: usd(500) },
          { description: "Labour", quantity: "1", unitPrice: usd(10_000) },
        ],
      },
    });
    expect(save.data!.invoiceSave.errors).toEqual([]);
    const id = save.data!.invoiceSave.invoice.id as string;
    // Two rates on one invoice, as lines of two tax categories have: 10 % on the filter and 5 % on the labour.
    const lines = await owner.invoiceLine.findMany({ where: { invoiceId: id }, orderBy: { position: "asc" } });
    await owner.invoiceLine.update({ where: { id: lines[0].id }, data: { taxRate: new Prisma.Decimal("0.1") } });
    await owner.invoiceLine.update({ where: { id: lines[1].id }, data: { taxRate: new Prisma.Decimal("0.05") } });
    // 4500 + 10000 before tax; 450 + 500 tax.
    await owner.invoice.update({ where: { id }, data: { subtotal: BigInt(14_500), taxTotal: BigInt(950), total: BigInt(15_450), balance: BigInt(15_450) } });

    expect(await totals(id)).toEqual({
      status: "DRAFT",
      subtotal: { amount: "14500" },
      discount: { amount: "500" },
      tax: { amount: "950" },
      taxes: [
        { rate: "0.1", amount: { amount: "450" } },
        { rate: "0.05", amount: { amount: "500" } },
      ],
      total: { amount: "15450" },
      paid: { amount: "0" },
      balance: { amount: "15450" },
    });

    await issue(id);
    expect((await pay(5_000, [{ invoiceId: id, amount: 5_000 }])).errors).toEqual([]);
    expect(await totals(id)).toMatchObject({ status: "PARTIALLY_PAID", total: { amount: "15450" }, paid: { amount: "5000" }, balance: { amount: "10450" } });
  });

  it("leave out a rate of zero and show no money on a void invoice", async () => {
    const save = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Visit", quantity: "1", unitPrice: usd(3_000) }] } });
    const id = save.data!.invoiceSave.invoice.id as string;
    await owner.invoiceLine.updateMany({ where: { invoiceId: id }, data: { taxRate: new Prisma.Decimal("0") } });
    await owner.invoice.update({ where: { id }, data: { subtotal: BigInt(3_000), taxTotal: BigInt(0), total: BigInt(3_000), balance: BigInt(3_000) } });
    await issue(id);
    expect((await run(VOID, { id, reason: "Wrong customer" })).data!.invoiceVoid.errors).toEqual([]);
    expect(await totals(id)).toMatchObject({ status: "VOID", discount: { amount: "0" }, tax: { amount: "0" }, taxes: [], paid: { amount: "0" } });
  });
});

describe("payments", () => {
  it("make an invoice partly paid, then paid, and close the order", async () => {
    const { invoiceId, orderId } = await completedOrder();
    await issue(invoiceId);
    const part = await pay(4_000, [{ invoiceId, amount: 4_000 }]);
    expect(part.errors).toEqual([]);
    expect(part.payment!).toMatchObject({ status: "SUCCEEDED", method: "CASH", allocations: [{ invoice: { status: "PARTIALLY_PAID", balance: { amount: "10000" } }, amount: { amount: "4000" } }] });
    const rest = await pay(10_000, [{ invoiceId, amount: 10_000 }]);
    expect(rest.payment!.allocations[0].invoice).toMatchObject({ status: "PAID", balance: { amount: "0" } });
    const shown = await order(orderId);
    expect(shown).toMatchObject({ status: "CLOSED", balance: { amount: "0" } });
    expect(shown.payments).toHaveLength(2);
  });

  // MVP-B8 with "own" of MVP-B7: the specialist of the visit takes cash for an order that the office created.
  it("are recorded by the specialist of the visit for the customer of the order", async () => {
    const login = await createLogin(owner, "Sid Specialist");
    const { employeeId } = await addMember(owner, company.id, login, "specialist");
    const created = await run(ORDER_CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } });
    const orderId = created.data!.orderCreate.salesOrder.id as string;
    const startsAt = new Date(Date.now() + MINUTE_MS);
    const held = await run(HOLD, { input: { kind: "ON_PREMISES", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS).toISOString(), locationId, employeeIds: [employeeId], orderId } });
    expect(held.data!.appointmentHold.errors).toEqual([]);
    await run(ORDER_CONFIRM, { id: orderId });
    const recorded = await staff(company.slug, login.cookie, RECORD, { input: { customerId, method: "CASH", amount: usd(2_000), allocations: [], orderId } });
    expect(recorded.data!.paymentRecordOffline.errors).toEqual([]);
    expect(recorded.data!.paymentRecordOffline.payment).toMatchObject({ status: "SUCCEEDED", order: { id: orderId } });
  });

  it("cannot give an invoice more than its balance, and must add up to their invoices", async () => {
    const { invoiceId } = await completedOrder();
    await issue(invoiceId);
    expect(strip((await pay(PRICE + 1, [{ invoiceId, amount: PRICE + 1 }])).errors)).toEqual([{ code: "GUARD_FAILED", reason: "amount_too_high" }]);
    expect(strip((await pay(5_000, [{ invoiceId, amount: 4_000 }])).errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    expect(strip((await pay(5_000, [])).errors)).toEqual([{ code: "VALIDATION", reason: "required" }]);
  });

  it("of two invoices named in the opposite order at the same time are both recorded, without a deadlock", { timeout: CONCURRENT_TEST_MS }, async () => {
    const lines = [{ description: "Call-out fee", quantity: "1", unitPrice: usd(10_000) }];
    const standalone = async () => (await run(SAVE, { input: { customerId, kind: "STANDALONE", lines } })).data!.invoiceSave.invoice.id as string;
    for (let attempt = 0; attempt < 5; attempt++) {
      const [first, second] = [await standalone(), await standalone()];
      for (const id of [first, second]) await issue(id);
      const answers = await Promise.all([
        run(RECORD, { input: { customerId, method: "CASH", amount: usd(200), allocations: [{ invoiceId: first, amount: usd(100) }, { invoiceId: second, amount: usd(100) }] } }),
        run(RECORD, { input: { customerId, method: "CASH", amount: usd(200), allocations: [{ invoiceId: second, amount: usd(100) }, { invoiceId: first, amount: usd(100) }] } }),
      ]);
      expect(answers.map((answer) => answer.errors ?? answer.data!.paymentRecordOffline.errors)).toEqual([[], []]);
    }
  });

  it("on the same two invoices taken back at the same time are both taken back, without a deadlock", { timeout: CONCURRENT_TEST_MS }, async () => {
    const lines = [{ description: "Call-out fee", quantity: "1", unitPrice: usd(10_000) }];
    const standalone = async () => (await run(SAVE, { input: { customerId, kind: "STANDALONE", lines } })).data!.invoiceSave.invoice.id as string;
    for (let attempt = 0; attempt < 10; attempt++) {
      const [first, second] = [await standalone(), await standalone()];
      for (const id of [first, second]) await issue(id);
      const one = await pay(200, [{ invoiceId: first, amount: 100 }, { invoiceId: second, amount: 100 }]);
      const other = await pay(200, [{ invoiceId: second, amount: 100 }, { invoiceId: first, amount: 100 }]);
      const answers = await Promise.all([one, other].map((paid) => run(RETURNED, { id: paid.payment!.id, reason: "Entered twice." })));
      expect(answers.map((answer) => answer.errors ?? answer.data!.paymentReturned.errors)).toEqual([[], []]);
    }
  });

  // S-16 of the security review: a recorded payment cannot claim a card, another customer or a day to come.
  it("are recorded as cash, check or bank, for the customer of each invoice and order, and never after today", async () => {
    const { invoiceId } = await completedOrder();
    await issue(invoiceId);
    const card = await run(RECORD, { input: { customerId, method: "CARD", amount: usd(1_000), allocations: [{ invoiceId, amount: usd(1_000) }] } });
    expect(card.errors?.[0].message).toContain("OfflinePaymentMethod");

    const other = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Otto Other" } })).data!
      .customerSave.customer.id as string;
    expect((await pay(1_000, [{ invoiceId, amount: 1_000 }], { customerId: other })).errors).toEqual([
      { code: "VALIDATION", reason: "invalid", field: ["input", "allocations", "0", "invoiceId"] },
    ]);
    const { orderId } = await startedOrder();
    expect((await pay(1_000, [], { customerId: other, orderId })).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "orderId"] }]);

    // One invoice named twice, once in capitals: the same row, so it is refused as named twice.
    expect((await pay(1_000, [{ invoiceId, amount: 500 }, { invoiceId: invoiceId.toUpperCase(), amount: 500 }])).errors).toEqual([
      { code: "VALIDATION", reason: "invalid", field: ["input", "allocations"] },
    ]);

    // Two days ahead is after today in every time zone.
    const later = new Date(Date.now() + 2 * DAY_MS).toISOString().slice(0, 10);
    expect((await pay(1_000, [{ invoiceId, amount: 1_000 }], { receivedOn: later })).errors).toEqual([{ code: "VALIDATION", reason: "time_future", field: ["input", "receivedOn"] }]);
    expect((await pay(1_000, [{ invoiceId, amount: 1_000 }], { receivedOn: "2026-02-30" })).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "receivedOn"] }]);
    const earlier = new Date(Date.now() - 2 * DAY_MS).toISOString().slice(0, 10);
    const done = await pay(1_000, [{ invoiceId, amount: 1_000 }], { receivedOn: earlier, method: "CHECK", note: "  Check 1042  " });
    expect(done.errors).toEqual([]);
    // #240: the note is kept and shown after saving.
    expect(done.payment).toMatchObject({ method: "CHECK", note: "Check 1042" });
  });

  // MVP-B8, done when 5.
  it("taken during the visit are on the invoice as soon as it is issued, and a full one closes the order", async () => {
    const { orderId, visitId } = await startedOrder();
    const cash = await pay(PRICE, [], { orderId });
    expect(cash.errors).toEqual([]);
    expect(cash.payment!).toMatchObject({ order: { id: orderId, balance: { amount: "0" } }, unallocated: { amount: String(PRICE) }, allocations: [] });
    // More than the balance of the order is refused.
    expect(strip((await pay(1, [], { orderId })).errors)).toEqual([{ code: "GUARD_FAILED", reason: "amount_too_high" }]);
    await finish(visitId);
    const invoiceId = (await order(orderId)).invoices[0].id;
    const issued = await issue(invoiceId);
    expect(issued).toMatchObject({ status: "PAID", balance: { amount: "0" } });
    expect(issued.payments.map((payment: { id: string }) => payment.id)).toEqual([cash.payment!.id]);
    expect((await order(orderId)).status).toBe("CLOSED");
  });

  it("taken for an order pay part of its invoice, the oldest first", async () => {
    const { orderId, visitId } = await startedOrder();
    const first = await pay(3_000, [], { orderId });
    const second = await pay(2_000, [], { orderId });
    await finish(visitId);
    const issued = await issue((await order(orderId)).invoices[0].id);
    expect(issued).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: "9000" } });
    expect(issued.payments.map((payment: { id: string }) => payment.id).sort()).toEqual([first.payment!.id, second.payment!.id].sort());
    expect((await order(orderId)).balance.amount).toBe("9000");
  });

  // #118, decided by team in owner's absence: the lines not billed yet still count while part of the order is billed.
  it("for an order with a paid invoice of part of it still pay the rest, which goes on the next invoice", async () => {
    const { orderId, visitId, lineIds } = await startedOrder([PRICE, 5_000]);
    const invoiceId = (await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId: lineIds[0], quantity: "1" }] } })).data!.invoiceSave.invoice.id as string;
    await issue(invoiceId);
    expect((await pay(PRICE, [{ invoiceId, amount: PRICE }])).errors).toEqual([]);
    expect((await order(orderId)).balance.amount).toBe("5000");
    expect(strip((await pay(5_001, [], { orderId })).errors)).toEqual([{ code: "GUARD_FAILED", reason: "amount_too_high" }]);
    expect((await pay(5_000, [], { orderId })).errors).toEqual([]);
    expect((await order(orderId)).balance.amount).toBe("0");
    await finish(visitId);
    const rest = (await order(orderId)).invoices.find((invoice: { id: string }) => invoice.id !== invoiceId);
    expect(await issue(rest.id)).toMatchObject({ status: "PAID" });
    expect((await order(orderId)).status).toBe("CLOSED");
  });

  it("for an order count its lines that no issued invoice bills, also when an invoice has lines of its own", async () => {
    const { orderId, lineIds } = await startedOrder([PRICE, 5_000]);
    const lines = [{ orderLineId: lineIds[0], quantity: "1" }, { description: "Parts", quantity: "1", unitPrice: usd(3_000) }];
    const invoiceId = (await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines } })).data!.invoiceSave.invoice.id as string;
    await issue(invoiceId);
    expect((await pay(PRICE + 3_000, [{ invoiceId, amount: PRICE + 3_000 }])).errors).toEqual([]);
    // The line of 50.00 is not billed yet; the parts of 30.00 were never part of the order.
    expect((await order(orderId)).balance.amount).toBe("5000");
  });

  // #118, decided by team in owner's absence: a day is "after today" only when it is after today at every location of
  // the invoices, whatever their order in the list.
  it("on invoices of locations in other time zones take a day that is today at one of them, in any order", async () => {
    const zones = ["Pacific/Kiritimati", "Pacific/Pago_Pago"];
    const invoices: string[] = [];
    for (const timeZone of zones) {
      const { invoiceId, orderId } = await completedOrder();
      await issue(invoiceId);
      const id = newId();
      await owner.location.create({ data: { id, tenantId: company.id, name: `Far ${id.slice(-6)}`, timeZone, businessHours: {}, address: ADDRESS } });
      await owner.salesOrder.update({ where: { id: orderId }, data: { locationId: id } });
      invoices.push(invoiceId);
    }
    // Kiritimati is 25 hours ahead of Pago Pago: its today is tomorrow there.
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zones[0] }).format(new Date());
    const [ahead, behind] = invoices;
    expect((await pay(200, [{ invoiceId: behind, amount: 100 }, { invoiceId: ahead, amount: 100 }], { receivedOn: today })).errors).toEqual([]);
    expect((await pay(200, [{ invoiceId: ahead, amount: 100 }, { invoiceId: behind, amount: 100 }], { receivedOn: today })).errors).toEqual([]);
  });

  it("taken back open the invoice again, and a closed order stays closed", async () => {
    const { invoiceId, orderId } = await completedOrder();
    await issue(invoiceId);
    const paid = await pay(PRICE, [{ invoiceId, amount: PRICE }]);
    expect((await order(orderId)).status).toBe("CLOSED");
    const back = await run(RETURNED, { id: paid.payment!.id, reason: "The check bounced." });
    expect(back.data!.paymentReturned.errors).toEqual([]);
    expect(back.data!.paymentReturned.payment).toMatchObject({ status: "FAILED", allocations: [] });
    const invoice = (await run(`query($id: ID!) { invoice(id: $id) { ${INVOICE} } }`, { id: invoiceId })).data!.invoice;
    expect(invoice).toMatchObject({ status: "OPEN", balance: { amount: String(PRICE) } });
    expect((await order(orderId)).status).toBe("CLOSED");
    expect(strip((await run(RETURNED, { id: paid.payment!.id, reason: "Again" })).data!.paymentReturned.errors)).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
  });

  it("taken back need a reason", async () => {
    const { invoiceId } = await completedOrder();
    await issue(invoiceId);
    const paid = await pay(1_000, [{ invoiceId, amount: 1_000 }]);
    expect(strip((await run(RETURNED, { id: paid.payment!.id, reason: " " })).data!.paymentReturned.errors)).toEqual([{ code: "GUARD_FAILED", reason: "reason_missing" }]);
  });
});

// S-17 of the security review: the database keeps the signs of lines and totals, also when a command has a defect.
describe("filters of the lists", () => {
  it("answer an id that is not an id with VALIDATION, not with an internal error", async () => {
    expect((await run("query { invoices(customerId: \"abc\") { totalCount } }")).errors?.[0].extensions?.code).toBe("VALIDATION");
    expect((await run("query { payments(collectedById: \"abc\") { totalCount } }")).errors?.[0].extensions?.code).toBe("VALIDATION");
  });
});

describe("the database", () => {
  it("refuses a line with no quantity, a negative price or a discount above its price, and a total below zero", async () => {
    const { invoiceId, lineIds } = await completedOrder();
    const [line] = await owner.invoiceLine.findMany({ where: { invoiceId } });
    for (const data of [{ quantity: "0" }, { unitPrice: BigInt(-1) }, { discount: BigInt(-1) }, { discount: BigInt(PRICE + 1) }]) {
      await expect(owner.invoiceLine.update({ where: { id: line.id }, data })).rejects.toThrow(/line_amounts/);
      await expect(owner.orderLine.update({ where: { id: lineIds[0] }, data })).rejects.toThrow(/line_amounts/);
    }
    await expect(owner.invoice.update({ where: { id: invoiceId }, data: { total: BigInt(-1) } })).rejects.toThrow(/invoice_total_check/);
    // The line that subtracts a deposit is the only negative line.
    const deposit = await owner.invoiceLine.update({ where: { id: line.id }, data: { depositInvoiceId: invoiceId, unitPrice: BigInt(-PRICE) } });
    expect(deposit.unitPrice).toBe(BigInt(-PRICE));
  });
});

// C-04 of the security review: history follows the read permission of the record and its range.
describe("the history of invoices and payments", () => {
  const HISTORY = "query($subject: SubjectInput!) { history(subject: $subject) { nodes { event } } }";

  it("is read only by people who may read the record", async () => {
    const { invoiceId, orderId } = await completedOrder();
    await issue(invoiceId);
    const paymentId = (await pay(PRICE, [{ invoiceId, amount: PRICE }])).payment!.id as string;
    const hr = await createLogin(owner, "Hana HR");
    await addMember(owner, company.id, hr, "hr");
    const south = await owner.location.create({ data: { id: newId(), tenantId: company.id, name: "South", timeZone: "America/Chicago", businessHours: {} } });
    const operations = await createLogin(owner, "Otto South");
    await addMember(owner, company.id, operations, "operations", { locationIds: [south.id] });
    const events = async (login: TestLogin, type: string, id: string) =>
      (await staff(company.slug, login.cookie, HISTORY, { subject: { type, id } })).data!.history.nodes.map((node: { event: string }) => node.event);

    expect(await events(founder, "INVOICE", invoiceId)).toContain("issued");
    expect(await events(founder, "PAYMENT", paymentId)).not.toEqual([]);
    // HR may read history, but not invoices, payments or orders.
    for (const [type, id] of [["INVOICE", invoiceId], ["PAYMENT", paymentId], ["SALES_ORDER", orderId]]) expect(await events(hr, type, id)).toEqual([]);
    // Operations at South does not reach records of the main location.
    for (const [type, id] of [["INVOICE", invoiceId], ["PAYMENT", paymentId], ["SALES_ORDER", orderId]]) expect(await events(operations, type, id)).toEqual([]);
    // Types without history, such as employees, answer nothing, also to the owner.
    expect(await events(founder, "EMPLOYEE", newId())).toEqual([]);
  });
});

// C-07 of the security review: money that names invoices of others does not show them.
describe("a specialist reading the payments of an own invoice", () => {
  it("does not see the invoices of others that the same payment paid", async () => {
    const login = await createLogin(owner, "Sara Seen");
    const { employeeId } = await addMember(owner, company.id, login, "specialist");
    const own = await completedOrder([PRICE], employeeId);
    const other = await completedOrder();
    await issue(own.invoiceId);
    await issue(other.invoiceId);
    const paid = await pay(2 * PRICE, [
      { invoiceId: own.invoiceId, amount: PRICE },
      { invoiceId: other.invoiceId, amount: PRICE },
    ]);
    expect(paid.errors).toEqual([]);
    const query = "query($id: ID!) { invoice(id: $id) { id payments { id allocations { invoice { id } } } } }";
    const shown = (await staff(company.slug, login.cookie, query, { id: own.invoiceId })).data!.invoice;
    expect(shown.payments.flatMap((payment: { allocations: { invoice: { id: string } }[] }) => payment.allocations.map((allocation) => allocation.invoice.id))).toEqual([own.invoiceId]);
    expect((await staff(company.slug, login.cookie, query, { id: other.invoiceId })).data!.invoice).toBeNull();
    // The office sees both.
    const office = (await run(query, { id: own.invoiceId })).data!.invoice;
    expect(office.payments[0].allocations.map((allocation: { invoice: { id: string } }) => allocation.invoice.id).sort()).toEqual([own.invoiceId, other.invoiceId].sort());
  });
});

// C-15 of the security review: an invoice by hand names only an order in the person's range.
describe("an invoice by hand from a member limited to another location", () => {
  it("cannot name an order of this location", async () => {
    const { orderId } = await completedOrder();
    const east = await owner.location.create({ data: { id: newId(), tenantId: company.id, name: "East", timeZone: "America/Chicago", businessHours: {} } });
    const login = await createLogin(owner, "Flo East");
    await addMember(owner, company.id, login, "finance", { locationIds: [east.id] });
    const answer = await staff(company.slug, login.cookie, SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ description: "Extra", quantity: "1", unitPrice: usd(1_000) }] } });
    expect(answer.data!.invoiceSave.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "orderId"] }]);
  });
});

describe("void invoices", () => {
  it("need no payments and a reason, and keep their number", async () => {
    const { invoiceId } = await completedOrder();
    const issued = await issue(invoiceId);
    const paid = await pay(1_000, [{ invoiceId, amount: 1_000 }]);
    // A partly paid invoice cannot be voided: the workflow allows it only from `open`, which has no money on it.
    expect(strip((await run(VOID, { id: invoiceId, reason: "Wrong price" })).data!.invoiceVoid.errors)).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
    await run(RETURNED, { id: paid.payment!.id, reason: "Entered by mistake" });
    expect(strip((await run(VOID, { id: invoiceId, reason: "" })).data!.invoiceVoid.errors)).toEqual([{ code: "GUARD_FAILED", reason: "reason_missing" }]);
    const voided = await run(VOID, { id: invoiceId, reason: "Wrong price" });
    expect(voided.data!.invoiceVoid.invoice).toMatchObject({ status: "VOID", number: issued.number });
    const numbers = (await run(INVOICES, { status: ["VOID"] })).data!.invoices.nodes.map((node: { number: string }) => node.number);
    expect(numbers).toContain(issued.number);
  });

  // MVP-B8, done when 7.
  it("are replaced by a new draft with the same order lines, and the order closes when that one is paid", async () => {
    const { invoiceId, orderId, lineIds } = await completedOrder();
    await issue(invoiceId);
    await run(VOID, { id: invoiceId, reason: "Wrong customer name" });
    expect((await order(orderId)).lines[0].isBilled).toBe(false);
    const save = await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId: lineIds[0], quantity: "1" }] } });
    expect(save.data!.invoiceSave.errors).toEqual([]);
    const replacement = save.data!.invoiceSave.invoice.id;
    expect((await order(orderId)).status).toBe("COMPLETED");
    await issue(replacement);
    expect((await order(orderId)).status).toBe("COMPLETED");
    await pay(PRICE, [{ invoiceId: replacement, amount: PRICE }]);
    expect((await order(orderId)).status).toBe("CLOSED");
  });

  it("can be drafts that are thrown away, which opens their lines again", async () => {
    const { invoiceId, orderId } = await completedOrder();
    const discarded = await run(DISCARD, { id: invoiceId });
    expect(discarded.data!.invoiceDiscard.invoice).toMatchObject({ status: "VOID", number: null });
    expect((await order(orderId)).lines[0].isBilled).toBe(false);
  });
});

/** A small random generator with a seed, so a failing sequence can be run again. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % below;
  };
}

let founderContext: RequestContext | null = null;

/** Runs a command as the founder, without the GraphQL layer, so a thousand sequences stay quick. */
async function command<Input>(definition: Command<Input, { id: string }>, input: Input) {
  founderContext ??= await contextOf(company.id, founder);
  return executeCommand(definition, { ...founderContext, requestId: newId(), now: new Date() }, input, { idempotencyKey: newId() });
}

// MVP-B8, done when 2: random sequences of payments and returns always leave the calculated balance and status. The
// commands run directly here; the tests above go through GraphQL.
describe("balance", () => {
  const SEQUENCES = 1_000;
  const INVOICES = 4;

  it(`is right after ${SEQUENCES} random sequences of payments and returns`, { timeout: 600_000 }, async () => {
    const next = random(Number(process.env.BALANCE_SEED ?? 20_261_217));
    const invoices: { id: string; total: number }[] = [];
    for (let index = 0; index < INVOICES; index += 1) {
      const total = 1_000 + next(9_000);
      const save = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: `Random ${index}`, quantity: "1", unitPrice: usd(total) }] } });
      invoices.push({ id: (await issue(save.data!.invoiceSave.invoice.id)).id, total });
    }
    const live: { id: string; parts: { invoice: number; amount: number }[] }[] = [];
    const expected = invoices.map((invoice) => invoice.total);
    const statusOf = (index: number) => (expected[index] === 0 ? "paid" : expected[index] === invoices[index].total ? "open" : "partially_paid");

    for (let sequence = 0; sequence < SEQUENCES; sequence += 1) {
      const steps = 1 + next(3);
      for (let step = 0; step < steps; step += 1) {
        if (live.length > 0 && next(3) === 0) {
          const [payment] = live.splice(next(live.length), 1);
          const back = await command(returnPayment, { id: payment.id, reason: "Random return" });
          expect(back).toMatchObject({ ok: true });
          for (const part of payment.parts) expected[part.invoice] += part.amount;
          continue;
        }
        // One or two invoices; sometimes more than the balance, which must be refused and change nothing.
        const chosen = [...new Set([next(INVOICES), next(INVOICES)].slice(0, 1 + next(2)))];
        const parts = chosen.map((invoice) => ({ invoice, amount: expected[invoice] === 0 ? 1 : 1 + next(expected[invoice] + (next(5) === 0 ? 50 : 0)) }));
        if (parts.some((part) => statusOf(part.invoice) === "paid")) continue;
        const total = parts.reduce((sum, part) => sum + part.amount, 0);
        const cents = (amount: number) => ({ amount: BigInt(amount), currency: "USD" });
        const answer = await command(recordOfflinePayment, {
          input: { customerId, method: "CASH", amount: cents(total), allocations: parts.map((part) => ({ invoiceId: invoices[part.invoice].id, amount: cents(part.amount) })) },
        });
        const tooHigh = parts.some((part) => part.amount > expected[part.invoice]);
        if (tooHigh) {
          expect(answer.ok ? [] : strip(answer.errors)).toEqual(parts.filter((part) => part.amount > expected[part.invoice]).map(() => ({ code: "GUARD_FAILED", reason: "amount_too_high" })));
          continue;
        }
        if (!answer.ok) throw new Error(JSON.stringify(answer.errors));
        for (const part of parts) expected[part.invoice] -= part.amount;
        live.push({ id: answer.value.id, parts });
      }
      const rows = await owner.invoice.findMany({ where: { id: { in: invoices.map((invoice) => invoice.id) } }, select: { id: true, balance: true, status: true } });
      const actual = invoices.map((invoice) => rows.find((row) => row.id === invoice.id)!);
      expect({ sequence, balances: actual.map((row) => Number(row.balance)), statuses: actual.map((row) => row.status) }).toEqual({
        sequence,
        balances: expected,
        statuses: expected.map((_, index) => statusOf(index)),
      });
    }
  });
});

// MVP-F9, done when 2: the customer shows what they owe, after each change.
describe("the balance of a customer", () => {
  it("is the balance of their issued invoices that wait for money", async () => {
    const other = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Owen Owes" } })).data!
      .customerSave.customer.id as string;
    const balance = async () => (await run("query($id: ID!) { customer(id: $id) { balance { amount } } }", { id: other })).data!.customer.balance.amount;
    const draft = await run(SAVE, { input: { customerId: other, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: usd(10_000) }] } });
    const invoiceId = draft.data!.invoiceSave.invoice.id;
    expect(await balance()).toBe("0");
    await issue(invoiceId);
    expect(await balance()).toBe("10000");
    const paid = await run(RECORD, { input: { customerId: other, method: "CASH", amount: usd(4_000), allocations: [{ invoiceId, amount: usd(4_000) }] } });
    expect(await balance()).toBe("6000");
    await run(RETURNED, { id: paid.data!.paymentRecordOffline.payment.id, reason: "Bounced" });
    expect(await balance()).toBe("10000");
  });
});

// #233: the page of a customer shows what they paid and the invoices and payments in their history.
describe("the customer of a paid invoice", () => {
  const TIMELINE = "query($id: ID!) { customerTimeline(customerId: $id) { nodes { kind title subject { type id } } } }";

  it("has the payments that are not taken back as lifetime value, and the invoice and payments on the timeline", async () => {
    const other = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Carl Cash" } })).data!
      .customerSave.customer.id as string;
    const spent = async () => (await run("query($id: ID!) { customer(id: $id) { lifetimeValue { amount currency } } }", { id: other })).data!.customer.lifetimeValue;
    const timeline = async () => (await run(TIMELINE, { id: other })).data!.customerTimeline.nodes.map((entry: { title: string }) => entry.title) as string[];
    const draft = await run(SAVE, { input: { customerId: other, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: usd(10_000) }] } });
    const invoiceId = draft.data!.invoiceSave.invoice.id as string;
    expect(await timeline()).toEqual([]);
    const { number } = await issue(invoiceId);
    const first = await run(RECORD, { input: { customerId: other, method: "CASH", amount: usd(4_000), allocations: [{ invoiceId, amount: usd(4_000) }] } });
    await run(RECORD, { input: { customerId: other, method: "CASH", amount: usd(6_000), allocations: [{ invoiceId, amount: usd(6_000) }] } });
    expect(await spent()).toEqual(usd(10_000));
    expect(new Set(await timeline())).toEqual(
      new Set([`Invoice ${number} issued`, `Invoice ${number}: Partly paid`, `Invoice ${number}: Paid`, "Payment of $40.00 received", "Payment of $60.00 received"]),
    );
    await run(RETURNED, { id: first.data!.paymentRecordOffline.payment.id, reason: "Bounced" });
    expect(await spent()).toEqual(usd(6_000));
    expect(await timeline()).toContain("Payment of $40.00 taken back");
  });
});

// #244: money taken for an order lowers the customer's balance until it is on an invoice, and visits are on the timeline.
describe("the customer of an order paid at the visit", () => {
  it("owes less by the money taken before the invoice, and has the visits of the order on the timeline", async () => {
    const shared = customerId;
    customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Vera Visit" } })).data!
      .customerSave.customer.id;
    try {
      const balance = async () => (await run("query($id: ID!) { customer(id: $id) { balance { amount } } }", { id: customerId })).data!.customer.balance.amount as string;
      const { orderId, visitId } = await startedOrder();
      expect(await balance()).toBe("0");
      expect((await pay(3_000, [], { orderId })).errors).toEqual([]);
      // Nothing is issued yet, so the company holds $30.00 of the customer.
      expect(await balance()).toBe("-3000");
      await finish(visitId);
      expect(await balance()).toBe("-3000");
      await issue((await order(orderId)).invoices[0].id);
      // The cash is now on the invoice: the customer owes the rest of it.
      expect(await balance()).toBe(String(PRICE - 3_000));

      const number = (await owner.salesOrder.findUniqueOrThrow({ where: { id: orderId } })).number;
      const titles = (await run("query($id: ID!) { customerTimeline(customerId: $id) { nodes { kind title subject { type id } } } }", { id: customerId })).data!.customerTimeline.nodes as {
        kind: string;
        title: string;
        subject: { type: string; id: string };
      }[];
      const visits = titles.filter((entry) => entry.subject.type === "APPOINTMENT");
      expect(visits.map((entry) => entry.title)).toEqual([`Visit for order ${number}: Done`, `Visit for order ${number}: In progress`, `Visit for order ${number} booked`]);
      expect(visits.every((entry) => entry.subject.id === visitId)).toBe(true);
    } finally {
      customerId = shared;
    }
  });
});

// #359, item 2: the page of an order shows its customer and its invoices, whose customer is the same one.
describe("the page of an order", () => {
  /** A read of customers by their ids, as customersByIds makes it. */
  const CUSTOMER_READ = /FROM "public"\."customer" WHERE "public"\."customer"\."id" IN \(\$/;

  it("reads the customer once for the order and its invoices", async () => {
    const { orderId } = await completedOrder();
    const query = "query($id: ID!) { order(id: $id) { customer { id displayName } invoices { id customer { id displayName } } } }";
    const { result, count } = await countQueries(() => run(query, { id: orderId }));
    const shown = result.data!.order;
    expect(shown.invoices).toHaveLength(1);
    expect(shown.invoices[0].customer).toEqual(shown.customer);
    expect(count.statements.filter((text) => CUSTOMER_READ.test(text))).toHaveLength(1);
  });
});
