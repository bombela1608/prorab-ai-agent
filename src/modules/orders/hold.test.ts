import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { middayZone } from "../../../test/midday-zone";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// PILOT-B6, hold and rework of orders, through the staff endpoint with a session.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const MINUTE_MS = 60_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
const PRICE = 14_000;
const EXTRA = 5_000;

const ORDER_FIELDS = "id status version holdReason allowedEvents lines { id } invoices { id status total { amount } lines { orderLineId } } appointments { id status }";
const ORDER = `query($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`;
const CREATE = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id lines { id } } errors { code reason } } }";
const UPDATE = "mutation($id: ID!, $input: SalesOrderInput!) { orderUpdate(id: $id, input: $input) { errors { code reason field } } }";
const VISIT_HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason } } }";
const VISIT_CONFIRM = "mutation($id: ID!) { appointmentConfirm(id: $id) { errors { code reason } } }";
const ORDER_CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason } } }";
const START = "mutation($id: ID!, $occurredAt: DateTime!) { appointmentStart(id: $id, occurredAt: $occurredAt) { errors { code reason } } }";
const FINISH = "mutation($id: ID!, $occurredAt: DateTime!) { appointmentFinish(id: $id, occurredAt: $occurredAt) { errors { code reason } } }";
const HOLD = `mutation($id: ID!, $reason: HoldReason!, $comment: String) { orderHold(id: $id, reason: $reason, comment: $comment) { salesOrder { ${ORDER_FIELDS} } errors { code reason field } } }`;
const RELEASE = `mutation($id: ID!) { orderRelease(id: $id) { salesOrder { ${ORDER_FIELDS} } errors { code reason } } }`;
const REWORK = `mutation($id: ID!, $reason: String!) { orderRework(id: $id, reason: $reason) { salesOrder { ${ORDER_FIELDS} } errors { code reason field } } }`;
const ISSUE = "mutation($id: ID!) { invoiceIssue(id: $id) { errors { code reason } } }";
const PAY = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { errors { code reason } } }";
const TASKS = "query($subject: SubjectInput) { tasks(subject: $subject) { nodes { title } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let serviceId: string;
let customerId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const line = (price: number, id?: string) => ({ ...(id ? { id } : {}), catalogItemId: serviceId, quantity: "1", unitPrice: usd(price), fulfilment: "APPOINTMENT" });

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Hana Hold");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  // Visits start a minute from now and last an hour; at midday they stay within the opening hours of one day.
  const zone = middayZone();
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: zone } });
  await owner.location.update({ where: { id: locationId }, data: { timeZone: zone, address: ADDRESS, businessHours: { weekly, exceptions: [] } } });
  const service = await run("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } } }", {
    input: { kind: "SERVICE", name: "Heater repair", unit: "visit", durationMinutes: 60, price: usd(PRICE) },
  });
  serviceId = service.data!.catalogItemSave.catalogItem.id;
  customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Rita Rework" } })).data!
    .customerSave.customer.id;
});

async function order(orderId: string) {
  return (await run(ORDER, { id: orderId })).data!.order;
}

/** Holds a visit of the order for a new worker, a minute from now; the answer of appointmentHold. */
async function holdVisit(orderId: string) {
  const employeeId = newId();
  await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: `Worker ${employeeId.slice(-4)}` } });
  const startsAt = new Date(Date.now() + MINUTE_MS);
  const endsAt = new Date(startsAt.getTime() + 60 * MINUTE_MS);
  return (await run(VISIT_HOLD, { input: { kind: "ON_PREMISES", startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), locationId, employeeIds: [employeeId], orderId } })).data!
    .appointmentHold;
}

/** A confirmed order with one scheduled visit. */
async function confirmedOrder() {
  const created = await run(CREATE, { input: { customerId, locationId, lines: [line(PRICE)] } });
  expect(created.data!.orderCreate.errors).toEqual([]);
  const orderId = created.data!.orderCreate.salesOrder.id as string;
  const held = await holdVisit(orderId);
  expect(held.errors).toEqual([]);
  expect((await run(ORDER_CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([]);
  return { orderId, visitId: held.appointment.id as string, lineId: created.data!.orderCreate.salesOrder.lines[0].id as string };
}

async function start(visitId: string) {
  expect((await run(START, { id: visitId, occurredAt: new Date().toISOString() })).data!.appointmentStart.errors).toEqual([]);
}

async function finish(visitId: string) {
  expect((await run(FINISH, { id: visitId, occurredAt: new Date().toISOString() })).data!.appointmentFinish.errors).toEqual([]);
}

/** A new scheduled visit of an order that is confirmed or in progress, started and finished. */
async function visitDone(orderId: string) {
  const held = await holdVisit(orderId);
  expect(held.errors).toEqual([]);
  expect((await run(VISIT_CONFIRM, { id: held.appointment.id })).data!.appointmentConfirm.errors).toEqual([]);
  await start(held.appointment.id);
  await finish(held.appointment.id);
}

/** A completed order with its draft invoice. */
async function completedOrder() {
  const made = await confirmedOrder();
  await start(made.visitId);
  await finish(made.visitId);
  const shown = await order(made.orderId);
  expect(shown.status).toBe("COMPLETED");
  return { ...made, invoiceId: shown.invoices[0].id as string };
}

describe("putting an order on hold", () => {
  it("cancels the open visits, keeps the reason, makes a task, and takes no visit until it is released", async () => {
    const { orderId, visitId } = await confirmedOrder();
    const held = (await run(HOLD, { id: orderId, reason: "PARTS", comment: "Waiting for the valve" })).data!.orderHold;
    expect(held.errors).toEqual([]);
    expect(held.salesOrder).toMatchObject({ status: "ON_HOLD", holdReason: "PARTS" });
    expect(held.salesOrder.allowedEvents).toEqual(expect.arrayContaining(["hold_released", "business_cancelled"]));
    expect(held.salesOrder.appointments).toEqual([{ id: visitId, status: "CANCELLED" }]);
    expect((await owner.appointment.findUniqueOrThrow({ where: { id: visitId } })).cancelReason).toBe("Waiting for the valve");
    const tasks = (await run(TASKS, { subject: { type: "SALES_ORDER", id: orderId } })).data!.tasks.nodes;
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toMatch(/on hold/);

    const blocked = await holdVisit(orderId);
    expect(blocked.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);

    const released = (await run(RELEASE, { id: orderId })).data!.orderRelease;
    expect(released.errors).toEqual([]);
    expect(released.salesOrder).toMatchObject({ status: "CONFIRMED", holdReason: null });
    expect((await holdVisit(orderId)).errors).toEqual([]);
  });

  it("is refused while a visit runs, and twice", async () => {
    const { orderId, visitId } = await confirmedOrder();
    await start(visitId);
    const running = (await run(HOLD, { id: orderId, reason: "CUSTOMER" })).data!.orderHold;
    expect(running.errors).toEqual([{ code: "GUARD_FAILED", reason: "visit_running", field: null }]);
    expect(running.salesOrder).toMatchObject({ status: "IN_PROGRESS", holdReason: null });

    const other = await confirmedOrder();
    expect((await run(HOLD, { id: other.orderId, reason: "PAYMENT" })).data!.orderHold.errors).toEqual([]);
    const again = (await run(HOLD, { id: other.orderId, reason: "OTHER" })).data!.orderHold;
    expect(again.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null, field: null }]);
    expect(again.salesOrder.holdReason).toBe("PAYMENT");
  });

  it("is released to in progress once work has started", async () => {
    const { orderId } = await completedOrder();
    expect((await run(REWORK, { id: orderId, reason: "Still leaks" })).data!.orderRework.errors).toEqual([]);
    expect((await run(HOLD, { id: orderId, reason: "PARTS" })).data!.orderHold.salesOrder.status).toBe("ON_HOLD");
    const released = (await run(RELEASE, { id: orderId })).data!.orderRelease;
    expect(released.errors).toEqual([]);
    expect(released.salesOrder.status).toBe("IN_PROGRESS");
  });

  it("cannot be released when the order is not on hold", async () => {
    const { orderId } = await confirmedOrder();
    expect((await run(RELEASE, { id: orderId })).data!.orderRelease.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
  });
});

describe("rework of a completed order", () => {
  it("needs a reason", async () => {
    const { orderId } = await completedOrder();
    const answer = (await run(REWORK, { id: orderId, reason: "  " })).data!.orderRework;
    expect(answer.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["reason"] }]);
    expect(answer.salesOrder.status).toBe("COMPLETED");
  });

  it("opens the order, which is completed by its next visit and bills only the new lines on a new draft", async () => {
    const { orderId, lineId, invoiceId } = await completedOrder();
    const opened = (await run(REWORK, { id: orderId, reason: "Pipe needs a second fitting" })).data!.orderRework;
    expect(opened.errors).toEqual([]);
    expect(opened.salesOrder.status).toBe("IN_PROGRESS");

    expect((await run(UPDATE, { id: orderId, input: { customerId, locationId, lines: [line(PRICE, lineId), line(EXTRA)] } })).data!.orderUpdate.errors).toEqual([]);
    await visitDone(orderId);
    const done = await order(orderId);
    expect(done.status).toBe("COMPLETED");
    expect(done.invoices).toHaveLength(2);
    const fresh = done.invoices.find((invoice: { id: string }) => invoice.id !== invoiceId);
    expect(fresh).toMatchObject({ status: "DRAFT", total: { amount: String(EXTRA) } });
    expect(fresh.lines).toHaveLength(1);
  });

  it("makes no new invoice without new lines", async () => {
    const { orderId } = await completedOrder();
    expect((await run(REWORK, { id: orderId, reason: "Check again" })).data!.orderRework.errors).toEqual([]);
    await visitDone(orderId);
    const done = await order(orderId);
    expect(done.status).toBe("COMPLETED");
    expect(done.invoices).toHaveLength(1);
  });

  it("cannot open a closed order", async () => {
    const { orderId, invoiceId } = await completedOrder();
    expect((await run(ISSUE, { id: invoiceId })).data!.invoiceIssue.errors).toEqual([]);
    const paid = await run(PAY, { input: { customerId, method: "CASH", amount: usd(PRICE), allocations: [{ invoiceId, amount: usd(PRICE) }] } });
    expect(paid.data!.paymentRecordOffline.errors).toEqual([]);
    expect((await order(orderId)).status).toBe("CLOSED");
    const answer = (await run(REWORK, { id: orderId, reason: "More work" })).data!.orderRework;
    expect(answer.errors).toEqual([{ code: "INVALID_TRANSITION", reason: null, field: null }]);
    expect(answer.salesOrder.status).toBe("CLOSED");
  });
});
