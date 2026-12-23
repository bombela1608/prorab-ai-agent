import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { applyRefundAnswer } from "@/modules/finance/refunds";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { dateInZone } from "@/platform/time/zones";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// #647: totals of money received count payments less their settled refunds (PILOT-B5), in the dashboard and on the
// customer. One company of its own, so its totals hold only the payments made here.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };

const SAVE = "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } errors { code reason } } }";
const ISSUE = "mutation($id: ID!) { invoiceIssue(id: $id) { errors { code reason } } }";
const RECORD = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code reason } } }";
const REFUND = `mutation($id: ID!, $amount: MoneyInput!, $creditNote: Boolean!) {
  paymentRefund(id: $id, amount: $amount, reason: "Returned goods", creditNote: $creditNote) { errors { code reason } } }`;
const CREDIT = `mutation($invoiceId: ID!, $amount: MoneyInput!) { creditNoteIssue(invoiceId: $invoiceId, amount: $amount, reason: "Discount") { errors { code reason } } }`;
const DASHBOARD = `query($period: DateRange!) {
  ownerDashboard(period: $period) { revenue { amount } weeks { revenue { amount } } topCustomers { customer { id } amount { amount } } } }`;
const CUSTOMER = "query($id: ID!) { customer(id: $id) { lifetimeValue { amount } balance { amount } credit { amount } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let period: { from: string; to: string };
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Tom Totals");
  company = await createStaffCompany(owner, founder);
  await owner.location.updateMany({ where: { tenantId: company.id }, data: { address: ADDRESS } });
  const { timeZone } = await owner.tenant.findUniqueOrThrow({ where: { id: company.id } });
  const today = dateInZone(new Date(), timeZone);
  period = { from: `${today.slice(0, 8)}01`, to: today };
});

async function customer(name: string): Promise<string> {
  return (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: name } })).data!.customerSave.customer.id;
}

/** An issued invoice of this customer, paid in full in cash. Returns the ids. */
async function paidInvoice(customerId: string, amount: number) {
  const saved = await run(SAVE, { input: { customerId, kind: "STANDALONE", lines: [{ description: "Work", quantity: "1", unitPrice: usd(amount) }] } });
  const invoiceId = saved.data!.invoiceSave.invoice.id as string;
  expect((await run(ISSUE, { id: invoiceId })).data!.invoiceIssue.errors).toEqual([]);
  const paid = await run(RECORD, { input: { customerId, method: "CASH", amount: usd(amount), allocations: [{ invoiceId, amount: usd(amount) }] } });
  expect(paid.data!.paymentRecordOffline.errors).toEqual([]);
  return { invoiceId, paymentId: paid.data!.paymentRecordOffline.payment.id as string };
}

const refund = async (paymentId: string, amount: number, creditNote = false) =>
  expect((await run(REFUND, { id: paymentId, amount: usd(amount), creditNote })).data!.paymentRefund.errors).toEqual([]);

describe("totals of money received", () => {
  it("subtract settled refunds in the dashboard, its weeks and its top customers", async () => {
    const big = await customer("Bea Big");
    const small = await customer("Sam Small");
    const first = await paidInvoice(big, 10_000);
    await paidInvoice(small, 6_000);
    // Bea paid most, until 7,000 of hers is given back.
    await refund(first.paymentId, 7_000, true);

    const dashboard = (await run(DASHBOARD, { period })).data!.ownerDashboard;
    expect(dashboard.revenue).toEqual({ amount: "9000" });
    expect(dashboard.weeks.at(-1).revenue).toEqual({ amount: "9000" });
    expect(dashboard.topCustomers.map((entry: { customer: { id: string }; amount: { amount: string } }) => [entry.customer.id, entry.amount.amount])).toEqual([
      [small, "6000"],
      [big, "3000"],
    ]);
  });

  it("subtract settled refunds from the lifetime value of a customer, whose balance is lower by their credit", async () => {
    const id = await customer("Liv Lifetime");
    const { invoiceId, paymentId } = await paidInvoice(id, 8_000);
    await refund(paymentId, 3_000);
    // The customer owes the 3,000 again: the refund came off the invoice without a credit note.
    expect((await run(CUSTOMER, { id })).data!.customer).toEqual({ lifetimeValue: { amount: "5000" }, balance: { amount: "3000" }, credit: { amount: "0" } });
    // A credit note of 4,000 cancels the 3,000 owed and frees 1,000 of the payment as credit.
    expect((await run(CREDIT, { invoiceId, amount: usd(4_000) })).data!.creditNoteIssue.errors).toEqual([]);
    expect((await run(CUSTOMER, { id })).data!.customer).toEqual({ lifetimeValue: { amount: "5000" }, balance: { amount: "-1000" }, credit: { amount: "1000" } });
    // Giving the credit back leaves nothing owed either way.
    await refund(paymentId, 1_000);
    expect((await run(CUSTOMER, { id })).data!.customer).toEqual({ lifetimeValue: { amount: "4000" }, balance: { amount: "0" }, credit: { amount: "0" } });
  });

  it("count a card refund in the balance and the lifetime value once the provider confirms it, not while it waits", async () => {
    const id = await customer("Wes Waiting");
    const saved = await run(SAVE, { input: { customerId: id, kind: "STANDALONE", lines: [{ description: "Work", quantity: "1", unitPrice: usd(8_000) }] } });
    const invoiceId = saved.data!.invoiceSave.invoice.id as string;
    expect((await run(ISSUE, { id: invoiceId })).data!.invoiceIssue.errors).toEqual([]);
    // A card payment that the provider took; the checkout writes these rows.
    const paymentId = newId();
    await owner.payment.create({
      data: { id: paymentId, tenantId: company.id, customerId: id, method: "card", status: "succeeded", amount: BigInt(8_000), capturedAmount: BigInt(8_000), currency: "USD", receivedOn: new Date(period.to), provider: "fake", providerRef: `pi_${paymentId}`, idempotencyKey: paymentId },
    });
    await owner.stateTransition.create({
      data: { id: newId(), tenantId: company.id, entityType: "payment", entityId: paymentId, event: "created", toState: "succeeded", actorType: "system", eventId: newId(), occurredAt: new Date() },
    });
    await owner.paymentAllocation.create({ data: { id: newId(), tenantId: company.id, paymentId, invoiceId, amount: BigInt(8_000) } });
    await owner.invoice.update({ where: { id: invoiceId }, data: { status: "paid", balance: BigInt(0) } });

    await refund(paymentId, 3_000);
    // While the refund waits for the provider its money is on its way back: the customer owes nothing yet (review of
    // #646), and the lifetime value keeps the payment whole.
    expect((await run(CUSTOMER, { id })).data!.customer).toEqual({ lifetimeValue: { amount: "8000" }, balance: { amount: "0" }, credit: { amount: "0" } });

    // The provider confirms it: the customer owes it again, the lifetime value loses it, and none of it is credit.
    const { id: refundId } = await owner.refund.findFirstOrThrow({ where: { tenantId: company.id, paymentId } });
    await withTenant(company.id, (tx) => applyRefundAnswer(tx, { tenantId: company.id, requestId: newId(), refundId, provider: "fake", answer: { ref: `re_${refundId}`, status: "succeeded" } }));
    expect((await run(CUSTOMER, { id })).data!.customer).toEqual({ lifetimeValue: { amount: "5000" }, balance: { amount: "3000" }, credit: { amount: "0" } });
  });
});
