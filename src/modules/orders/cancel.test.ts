import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { executeCommand } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { middayZone } from "../../../test/midday-zone";
import { contextOf, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { customerCancelOrder } from "./commands";

// PILOT-B6, the rule for late cancelling (#451): done when 3, each rule 1 minute before and 1 minute after the limit.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
const PRICE = 14_000;
/** The fee of the rule in cents, and the hours before a visit that are free. */
const FEE = 4_500;
const FREE_HOURS = 2;
/** Visits start this long from now, so the limit lies in the future. */
const VISIT_IN_MS = 3 * HOUR_MS;

const CREATE = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id number } errors { code reason } } }";
const VISIT_HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason } } }";
const ORDER_CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason } } }";
const SETTING = "mutation($value: JSON!) { tenantSettingSet(key: \"orders.cancellation\", value: $value) { errors { code reason field } } }";
const SETTINGS = "{ settings { key value } }";
const CANCEL = "mutation($id: ID!, $chargeFee: Boolean) { orderCustomerCancel(id: $id, chargeFee: $chargeFee) { salesOrder { status } errors { code reason field } } }";
const PAY = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { errors { code reason } } }";
const TASKS = "query($subject: SubjectInput) { tasks(subject: $subject) { nodes { title } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let serviceId: string;
let customerId: string;
let member: RequestContext;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Cora Cancel");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  // At midday, a visit 3 hours from now stays within one day of the opening hours.
  const zone = middayZone();
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: zone } });
  await owner.location.update({ where: { id: locationId }, data: { timeZone: zone, address: ADDRESS, businessHours: { weekly, exceptions: [] } } });
  const service = await run("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } } }", {
    input: { kind: "SERVICE", name: "Gutter cleaning", unit: "visit", durationMinutes: 60, price: usd(PRICE) },
  });
  serviceId = service.data!.catalogItemSave.catalogItem.id;
  customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Lena Late" } })).data!
    .customerSave.customer.id;
  member = await contextOf(company.id, founder);
});

async function setRule(late: "free" | "fee" | "ask", fee = FEE, taxed?: boolean) {
  expect((await run(SETTING, { value: { freeHours: FREE_HOURS, late, fee, ...(taxed === undefined ? {} : { taxed }) } })).data!.tenantSettingSet.errors).toEqual([]);
}

/** A confirmed order with one visit; the limit of free cancelling is FREE_HOURS before the visit. */
async function confirmedOrder() {
  const created = await run(CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } });
  expect(created.data!.orderCreate.errors).toEqual([]);
  const { id: orderId, number } = created.data!.orderCreate.salesOrder as { id: string; number: string };
  const employeeId = newId();
  await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: `Worker ${employeeId.slice(-4)}` } });
  const startsAt = new Date(Math.ceil((Date.now() + VISIT_IN_MS) / MINUTE_MS) * MINUTE_MS);
  const held = await run(VISIT_HOLD, {
    input: { kind: "ON_PREMISES", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + HOUR_MS).toISOString(), locationId, employeeIds: [employeeId], orderId },
  });
  expect(held.data!.appointmentHold.errors).toEqual([]);
  expect((await run(ORDER_CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([]);
  const limit = startsAt.getTime() - FREE_HOURS * HOUR_MS;
  return { orderId, number, inTime: new Date(limit - MINUTE_MS), late: new Date(limit + MINUTE_MS) };
}

/** Cancels as the customer, as the portal and a link will, at the given time; or as another actor. */
function cancelAsCustomer(orderId: string, at: Date, actor: RequestContext["actor"] = { type: "customer", id: customerId }) {
  const context: RequestContext = { ...member, actor, requestId: newId(), now: at };
  return executeCommand(customerCancelOrder, context, { id: orderId }, { idempotencyKey: newId() });
}

/** Cancels as a member of the office at the given time. */
function cancelAsMember(orderId: string, at: Date, chargeFee?: boolean) {
  return executeCommand(customerCancelOrder, { ...member, requestId: newId(), now: at }, { id: orderId, chargeFee }, { idempotencyKey: newId() });
}

const statusOf = async (orderId: string) => (await owner.salesOrder.findUniqueOrThrow({ where: { id: orderId } })).status;
const feeInvoices = (number: string) => owner.invoice.findMany({ where: { tenantId: company.id, kind: "standalone", lines: { some: { description: { contains: `order ${number}` } } } }, include: { lines: true } });
const tasksOf = async (orderId: string) => (await run(TASKS, { subject: { type: "SALES_ORDER", id: orderId } })).data!.tasks.nodes.map((task: { title: string }) => task.title);

describe("the rule for late cancelling, when the customer cancels", () => {
  it("starts as 24 hours and ask", async () => {
    const settings = (await run(SETTINGS)).data!.settings as { key: string; value: unknown }[];
    expect(settings.find((setting) => setting.key === "orders.cancellation")?.value).toEqual({ freeHours: 24, late: "ask", fee: 0, taxed: false });
  });

  it("free: cancels 1 minute before and 1 minute after the limit, without a fee", async () => {
    await setRule("free");
    for (const at of ["inTime", "late"] as const) {
      const order = await confirmedOrder();
      expect((await cancelAsCustomer(order.orderId, order[at])).ok, at).toBe(true);
      expect(await statusOf(order.orderId), at).toBe("cancelled");
      expect(await feeInvoices(order.number), at).toEqual([]);
    }
  });

  it("fee: cancels in time without a fee, and late with a draft invoice of the fee that is not linked to the order", async () => {
    await setRule("fee");
    const early = await confirmedOrder();
    expect((await cancelAsCustomer(early.orderId, early.inTime)).ok).toBe(true);
    expect(await statusOf(early.orderId)).toBe("cancelled");
    expect(await feeInvoices(early.number)).toEqual([]);

    const late = await confirmedOrder();
    expect((await cancelAsCustomer(late.orderId, late.late)).ok).toBe(true);
    expect(await statusOf(late.orderId)).toBe("cancelled");
    const [invoice, ...more] = await feeInvoices(late.number);
    expect(more).toEqual([]);
    expect(invoice).toMatchObject({ status: "draft", customerId, orderId: null, total: BigInt(FEE) });
    expect(invoice.lines).toHaveLength(1);
    expect(invoice.lines[0].taxRate.toString()).toBe("0");
  });

  // Decided 2026-12-22: whether the fee is taxed is a switch of the company, off at the start.
  it("fee: puts the tax rate of the company on the fee only when the rule says taxed", async () => {
    const rates = await owner.taxRate.findMany({ where: { tenantId: company.id } });
    const tenth = { id: newId(), tenantId: company.id, jurisdiction: "US", taxCategory: "standard", rate: "0.1", validFrom: new Date("2020-01-01") };
    // The rate of the workspace, or a rate of our own when the workspace has none.
    if (rates.length > 0) await owner.taxRate.updateMany({ where: { tenantId: company.id }, data: { rate: "0.1" } });
    else await owner.taxRate.create({ data: tenth });
    try {
      await setRule("fee");
      const untaxed = await confirmedOrder();
      expect((await cancelAsCustomer(untaxed.orderId, untaxed.late)).ok).toBe(true);
      expect((await feeInvoices(untaxed.number))[0].lines[0].taxRate.toString()).toBe("0");

      await setRule("fee", FEE, true);
      const taxed = await confirmedOrder();
      expect((await cancelAsCustomer(taxed.orderId, taxed.late)).ok).toBe(true);
      expect((await feeInvoices(taxed.number))[0].lines[0].taxRate.toString()).toBe("0.1");
    } finally {
      if (rates.length > 0) for (const rate of rates) await owner.taxRate.update({ where: { id: rate.id }, data: { rate: rate.rate } });
      else await owner.taxRate.delete({ where: { id: tenth.id } });
    }
  });

  it("ask: cancels in time, and late keeps the order with its visit and gives the office a task", async () => {
    await setRule("ask");
    const early = await confirmedOrder();
    expect((await cancelAsCustomer(early.orderId, early.inTime)).ok).toBe(true);
    expect(await statusOf(early.orderId)).toBe("cancelled");

    const late = await confirmedOrder();
    expect((await cancelAsCustomer(late.orderId, late.late)).ok).toBe(true);
    expect(await statusOf(late.orderId)).toBe("confirmed");
    expect(await owner.appointment.count({ where: { orderId: late.orderId, status: "scheduled" } })).toBe(1);
    expect(await tasksOf(late.orderId)).toEqual([expect.stringMatching(/cancels late/)]);
    expect(await feeInvoices(late.number)).toEqual([]);
    // The customer clicks again: still one task for the office.
    expect((await cancelAsCustomer(late.orderId, new Date(late.late.getTime() + MINUTE_MS))).ok).toBe(true);
    expect(await tasksOf(late.orderId)).toEqual([expect.stringMatching(/cancels late/)]);
  });

  it("counts a cancellation by the system as none of the customer's: under ask it cancels at once", async () => {
    await setRule("ask");
    const order = await confirmedOrder();
    expect((await cancelAsCustomer(order.orderId, order.late, { type: "system", id: null })).ok).toBe(true);
    expect(await statusOf(order.orderId)).toBe("cancelled");
    expect(await tasksOf(order.orderId)).toEqual([]);
  });
});

describe("a member of the office", () => {
  it("cancels late at once under ask, and charges the fee only with chargeFee", async () => {
    await setRule("ask");
    const plain = await confirmedOrder();
    expect((await cancelAsMember(plain.orderId, plain.late)).ok).toBe(true);
    expect(await statusOf(plain.orderId)).toBe("cancelled");
    expect(await feeInvoices(plain.number)).toEqual([]);

    const charged = await confirmedOrder();
    expect((await cancelAsMember(charged.orderId, charged.late, true)).ok).toBe(true);
    expect(await statusOf(charged.orderId)).toBe("cancelled");
    expect((await feeInvoices(charged.number)).map((invoice) => invoice.total)).toEqual([BigInt(FEE)]);
  });

  it("gets VALIDATION for chargeFee in time or without a fee in the rule", async () => {
    await setRule("ask");
    const early = await confirmedOrder();
    const inTime = await cancelAsMember(early.orderId, early.inTime, true);
    expect(inTime.ok ? [] : inTime.errors).toEqual([expect.objectContaining({ code: "VALIDATION", reason: "not_late", field: ["chargeFee"] })]);
    expect(await statusOf(early.orderId)).toBe("confirmed");

    await setRule("ask", 0);
    const late = await confirmedOrder();
    const noFee = await cancelAsMember(late.orderId, late.late, true);
    expect(noFee.ok ? [] : noFee.errors).toEqual([expect.objectContaining({ code: "VALIDATION", reason: "fee_missing", field: ["chargeFee"] })]);
  });

  it("sends chargeFee through the staff endpoint", async () => {
    await setRule("ask");
    const order = await confirmedOrder();
    // Now is long before the limit, so the cancellation is in time.
    const answer = (await run(CANCEL, { id: order.orderId, chargeFee: true })).data!.orderCustomerCancel;
    expect(answer.errors).toEqual([{ code: "VALIDATION", reason: "not_late", field: ["chargeFee"] }]);
    expect((await run(CANCEL, { id: order.orderId })).data!.orderCustomerCancel).toEqual({ salesOrder: { status: "CANCELLED" }, errors: [] });
  });

  it("cannot save the rule fee without a fee", async () => {
    const answer = (await run(SETTING, { value: { freeHours: FREE_HOURS, late: "fee", fee: 0 } })).data!.tenantSettingSet;
    expect(answer.errors).toEqual([expect.objectContaining({ code: "VALIDATION" })]);
  });
});

describe("a cancelled order with money taken", () => {
  it("gives the office a task to give the money back, and none without money", async () => {
    await setRule("free");
    const paid = await confirmedOrder();
    const payment = await run(PAY, { input: { customerId, orderId: paid.orderId, method: "CASH", amount: usd(2_000), allocations: [] } });
    expect(payment.data!.paymentRecordOffline.errors).toEqual([]);
    expect((await run(CANCEL, { id: paid.orderId })).data!.orderCustomerCancel.errors).toEqual([]);
    expect(await tasksOf(paid.orderId)).toEqual([expect.stringMatching(/give back the money/)]);

    const unpaid = await confirmedOrder();
    expect((await run(CANCEL, { id: unpaid.orderId })).data!.orderCustomerCancel.errors).toEqual([]);
    expect(await tasksOf(unpaid.orderId)).toEqual([]);
  });
});
