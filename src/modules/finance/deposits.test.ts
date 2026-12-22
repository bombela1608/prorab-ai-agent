import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { fireDueTimers } from "@/platform/transitions/timers";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// PILOT-B5 part 2: deposits. A deposit invoice holds its order until it is paid or void, and the final invoice subtracts
// it. Through the staff GraphQL endpoint as the pages use it.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };

const SAVE = "mutation($id: ID, $input: InvoiceInput!) { invoiceSave(id: $id, input: $input) { invoice { id } errors { code reason field } } }";
const ISSUE = "mutation($id: ID!) { invoiceIssue(id: $id) { invoice { id number total { amount } balance { amount } lines { description unitPrice { amount } total { amount } } } errors { code reason } } }";
const VOID = "mutation($id: ID!, $reason: String!) { invoiceVoid(id: $id, reason: $reason) { errors { code reason } } }";
const CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason } } }";
const RECORD = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code reason } } }";
const ORDER = "query($id: ID!) { order(id: $id) { status total { amount } balance { amount } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let customerId: string;
let serviceId: string;
let locationId: string;
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (cents: number) => ({ amount: String(cents), currency: "USD" });
const order = async (id: string) => (await run(ORDER, { id })).data!.order as { status: string; total: { amount: string }; balance: { amount: string } };

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Dora Deposit");
  company = await createStaffCompany(owner, founder);
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { address: ADDRESS } });
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Paula Payer" } })).data!
    .customerSave.customer.id;
  const service = await run("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } } }", {
    input: { kind: "SERVICE", name: "Deck build", unit: "job", durationMinutes: 60, price: usd(100000) },
  });
  serviceId = service.data!.catalogItemSave.catalogItem.id;
});

/** A requested order of one $1,000 service. */
async function requestedOrder(): Promise<string> {
  const created = await run("mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id } errors { code } } }", {
    input: { customerId, locationId, name: "Deck", lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] },
  });
  expect(created.data!.orderCreate.errors).toEqual([]);
  return created.data!.orderCreate.salesOrder.id;
}

/** An issued deposit invoice of this amount for the order. */
async function deposit(orderId: string, cents: number) {
  const saved = await run(SAVE, { input: { customerId, orderId, kind: "DEPOSIT", lines: [{ quantity: "1", unitPrice: usd(cents) }] } });
  expect(saved.data!.invoiceSave.errors).toEqual([]);
  const issued = await run(ISSUE, { id: saved.data!.invoiceSave.invoice.id });
  expect(issued.data!.invoiceIssue.errors).toEqual([]);
  return issued.data!.invoiceIssue.invoice as { id: string; number: string; total: { amount: string } };
}

async function pay(input: Record<string, unknown>) {
  const answer = await run(RECORD, { input: { customerId, method: "CASH", ...input } });
  expect(answer.data!.paymentRecordOffline.errors).toEqual([]);
}

describe("a deposit", () => {
  it("holds the order until it is paid, and the final invoice subtracts it (done when 6 and 7)", async () => {
    const orderId = await requestedOrder();
    const total = BigInt((await order(orderId)).total.amount);
    const held = await deposit(orderId, 30000);
    // A deposit carries no tax: the whole tax is on the final invoice.
    expect(held.total.amount).toBe("30000");
    expect((await order(orderId)).balance.amount).toBe(String(total));

    expect((await run(CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([{ code: "GUARD_FAILED", reason: "deposit_unpaid" }]);
    await pay({ amount: usd(30000), allocations: [{ invoiceId: held.id, amount: usd(30000) }] });
    // Paid, the deposit no longer holds the order: what stops it now is the visit that this test does not plan.
    expect((await run(CONFIRM, { id: orderId })).data!.orderConfirm.errors).toEqual([{ code: "GUARD_FAILED", reason: "visit_missing" }]);
    expect((await order(orderId)).balance.amount).toBe(String(total - BigInt(30000)));

    // Confirming needs a planned visit, which is not what this test is about, so the order is set to confirmed directly.
    await owner.salesOrder.update({ where: { id: orderId }, data: { status: "confirmed" } });
    // Cash at the visit, before the final invoice (done when 7).
    await pay({ amount: usd(20000), orderId, allocations: [] });
    expect((await order(orderId)).balance.amount).toBe(String(total - BigInt(50000)));

    const { id: orderLineId } = await owner.orderLine.findFirstOrThrow({ where: { orderId } });
    const draft = await run(SAVE, { input: { customerId, orderId, kind: "FINAL", lines: [{ orderLineId, quantity: "1" }] } });
    expect(draft.data!.invoiceSave.errors).toEqual([]);
    const final = await run(ISSUE, { id: draft.data!.invoiceSave.invoice.id });
    expect(final.data!.invoiceIssue.errors).toEqual([]);
    const invoice = final.data!.invoiceIssue.invoice;
    // $1,000 plus tax less the deposit of $300 in its own line, less the $200 taken at the visit (done when 6).
    expect(invoice.lines.at(-1)).toEqual({ description: `Deposit, invoice ${held.number}`, unitPrice: { amount: "-30000" }, total: { amount: "-30000" } });
    expect(invoice.total.amount).toBe(String(total - BigInt(30000)));
    expect(invoice.balance.amount).toBe(String(total - BigInt(50000)));
    expect((await order(orderId)).balance.amount).toBe(String(total - BigInt(50000)));
  });

  it("is one line, and the deposits of an order stay below its total", async () => {
    const orderId = await requestedOrder();
    const total = Number((await order(orderId)).total.amount);
    const tooMuch = await run(SAVE, { input: { customerId, orderId, kind: "DEPOSIT", lines: [{ quantity: "1", unitPrice: usd(total) }] } });
    expect(tooMuch.data!.invoiceSave.errors).toEqual([{ code: "GUARD_FAILED", reason: "amount_too_high", field: ["input", "lines", "0", "unitPrice"] }]);
    const twoLines = await run(SAVE, {
      input: { customerId, orderId, kind: "DEPOSIT", lines: [{ quantity: "1", unitPrice: usd(100) }, { quantity: "1", unitPrice: usd(100) }] },
    });
    expect(twoLines.data!.invoiceSave.errors[0]).toMatchObject({ code: "VALIDATION", field: ["input", "lines"] });
    const withoutOrder = await run(SAVE, { input: { customerId, kind: "DEPOSIT", lines: [{ quantity: "1", unitPrice: usd(100) }] } });
    expect(withoutOrder.data!.invoiceSave.errors[0]).toMatchObject({ code: "VALIDATION", reason: "required", field: ["input", "orderId"] });

    // Two deposits together stay below the total too.
    await deposit(orderId, total / 2);
    const second = await run(SAVE, { input: { customerId, orderId, kind: "DEPOSIT", lines: [{ quantity: "1", unitPrice: usd(total / 2) }] } });
    expect(second.data!.invoiceSave.errors[0]).toMatchObject({ code: "GUARD_FAILED", reason: "amount_too_high" });
  });

  it("keeps a request from expiring while open; voided, it lets the request expire", async () => {
    const orderId = await requestedOrder();
    const held = await deposit(orderId, 10000);
    const past = new Date(Date.now() - 1000);
    await owner.timer.create({ data: { id: newId(), tenantId: company.id, entityType: "sales_order", entityId: orderId, event: "request_expired", fireAt: past } });
    await fireDueTimers(new Date(), { tenantId: company.id });
    expect((await order(orderId)).status).toBe("REQUESTED");

    expect((await run(VOID, { id: held.id, reason: "Customer will pay at the visit" })).data!.invoiceVoid.errors).toEqual([]);
    await fireDueTimers(new Date(Date.now() + 1000), { tenantId: company.id });
    expect((await order(orderId)).status).toBe("CANCELLED");
  });
});
