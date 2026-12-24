import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock, storeOf } from "./api";

// PILOT-F5 (#388): the mock of paymentRefund, creditNoteIssue and invoiceWriteOff answers as PILOT-B5 will.

async function run<Data>(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
type Errors = { code: string; reason: string | null; field: string[] | null }[];
type InvoiceMoney = { id: string; status: string; total: { amount: string }; paid: { amount: string }; balance: { amount: string }; creditNotes: { number: string; amount: { amount: string } }[] };
const INVOICE = "id status total { amount } paid { amount } balance { amount } creditNotes { number amount { amount } }";
const REFUND = `mutation($id: ID!, $amount: MoneyInput!, $reason: String!, $creditNote: Boolean!, $invoiceId: ID) {
  paymentRefund(id: $id, amount: $amount, reason: $reason, creditNote: $creditNote, invoiceId: $invoiceId) {
    payment { status refunds { amount { amount } settledAt creditNote { number } invoice { id } } }
    errors { code reason field }
  }
}`;
type Refunded = { paymentRefund: { payment: { status: string; refunds: { amount: { amount: string }; settledAt: string | null; creditNote: { number: string } | null; invoice: { id: string } | null }[] }; errors: Errors } };

beforeEach(() => resetMock());

/** A new customer's issued invoice of $100.00 with tax, paid in full in cash; the payment and the invoice. */
async function paidInvoice() {
  const { customers } = await run<{ customers: { nodes: { id: string }[] } }>("{ customers(first: 1) { nodes { id } } }");
  const customerId = customers.nodes[0].id;
  const { invoiceSave } = await run<{ invoiceSave: { invoice: { id: string; total: { amount: string } } } }>(
    "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id total { amount } } } }",
    { input: { customerId, kind: "STANDALONE", lines: [{ description: "Filter", quantity: "1", unitPrice: usd(10_000) }] } },
  );
  const invoiceId = invoiceSave.invoice.id;
  const total = Number(invoiceSave.invoice.total.amount);
  await run("mutation($id: ID!) { invoiceIssue(id: $id) { errors { code } } }", { id: invoiceId });
  const { paymentRecordOffline } = await run<{ paymentRecordOffline: { payment: { id: string } } }>(
    "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } } }",
    { input: { customerId, method: "CASH", amount: usd(total), allocations: [{ invoiceId, amount: usd(total) }] } },
  );
  return { customerId, invoiceId, total, paymentId: paymentRecordOffline.payment.id };
}

const invoiceOf = async (id: string) => (await run<{ invoice: InvoiceMoney }>(`query($id: ID!) { invoice(id: $id) { ${INVOICE} } }`, { id })).invoice;
const creditOf = async (id: string) => (await run<{ customer: { credit: { amount: string } } }>("query($id: ID!) { customer(id: $id) { credit { amount } } }", { id })).customer.credit.amount;

describe("paymentRefund in the mock", () => {
  it("with a credit note keeps the invoice paid, and settles a cash refund at once", async () => {
    const { invoiceId, paymentId } = await paidInvoice();
    const { paymentRefund } = await run<Refunded>(REFUND, { id: paymentId, amount: usd(3_000), reason: "Late", creditNote: true, invoiceId });
    expect(paymentRefund.errors).toEqual([]);
    expect(paymentRefund.payment.status).toBe("PARTIALLY_REFUNDED");
    expect(paymentRefund.payment.refunds[0]).toMatchObject({ amount: { amount: "3000" }, creditNote: { number: "CN-1" }, invoice: { id: invoiceId } });
    expect(paymentRefund.payment.refunds[0].settledAt).not.toBeNull();
    const invoice = await invoiceOf(invoiceId);
    expect(invoice).toMatchObject({ status: "PAID", balance: { amount: "0" }, creditNotes: [{ number: "CN-1", amount: { amount: "3000" } }] });
  });

  it("without a credit note makes the customer owe the part again, and a card refund waits for Stripe", async () => {
    const { invoiceId, paymentId, total } = await paidInvoice();
    // Card payments come from Stripe, not from paymentRecordOffline.
    storeOf(mockSession("alpha", "Owner")!.tenantId).get("Payment", paymentId)!.method = "CARD";
    const { paymentRefund } = await run<Refunded>(REFUND, { id: paymentId, amount: usd(total), reason: "Not done", creditNote: false });
    expect(paymentRefund.errors).toEqual([]);
    expect(paymentRefund.payment.status).toBe("REFUNDED");
    expect(paymentRefund.payment.refunds[0]).toMatchObject({ settledAt: null, creditNote: null, invoice: { id: invoiceId } });
    expect(await invoiceOf(invoiceId)).toMatchObject({ status: "OPEN", balance: { amount: String(total) }, paid: { amount: "0" } });
  });

  it("gives back the credit of the customer first, without changing the invoice", async () => {
    const { customerId, invoiceId, paymentId } = await paidInvoice();
    await run("mutation($invoiceId: ID!, $amount: MoneyInput!) { creditNoteIssue(invoiceId: $invoiceId, amount: $amount, reason: \"Late\") { errors { code } } }", { invoiceId, amount: usd(2_000) });
    expect(await creditOf(customerId)).toBe("2000");
    const { paymentRefund } = await run<Refunded>(REFUND, { id: paymentId, amount: usd(2_000), reason: "Credit back", creditNote: false });
    expect(paymentRefund.errors).toEqual([]);
    expect(paymentRefund.payment.refunds[0]).toMatchObject({ invoice: null, creditNote: null });
    expect(await creditOf(customerId)).toBe("0");
    expect(await invoiceOf(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
  });

  it("refuses more than is left, no reason, an invoice of another payment and a refunded payment", async () => {
    const { paymentId, total } = await paidInvoice();
    const refuse = async (variables: Record<string, unknown>) =>
      (await run<Refunded>(REFUND, { id: paymentId, amount: usd(1_000), reason: "Late", creditNote: true, ...variables })).paymentRefund.errors;
    expect(await refuse({ amount: usd(total + 1) })).toEqual([{ code: "VALIDATION", reason: "more_than_left", field: ["amount"] }]);
    expect(await refuse({ amount: usd(0) })).toEqual([{ code: "VALIDATION", reason: "not_positive", field: ["amount"] }]);
    expect(await refuse({ amount: { amount: "1000", currency: "EUR" } })).toEqual([{ code: "VALIDATION", reason: "wrong_currency", field: ["amount"] }]);
    expect(await refuse({ reason: " " })).toEqual([{ code: "VALIDATION", reason: "required", field: ["reason"] }]);
    expect(await refuse({ invoiceId: "01960000-0000-7000-8000-000000000000" })).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["invoiceId"] }]);
    expect(await refuse({ amount: usd(total) })).toEqual([]);
    expect(await refuse({})).toEqual([{ code: "GUARD_FAILED", reason: "not_refundable", field: null }]);
  });
});

describe("creditNoteIssue in the mock", () => {
  it("lowers the balance of an open invoice and refuses more than the total less earlier notes", async () => {
    const { customers } = await run<{ customers: { nodes: { id: string }[] } }>("{ customers(first: 1) { nodes { id } } }");
    const { invoiceSave } = await run<{ invoiceSave: { invoice: { id: string; total: { amount: string } } } }>(
      "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id total { amount } } } }",
      { input: { customerId: customers.nodes[0].id, kind: "STANDALONE", lines: [{ description: "Filter", quantity: "1", unitPrice: usd(10_000) }] } },
    );
    const id = invoiceSave.invoice.id;
    const total = Number(invoiceSave.invoice.total.amount);
    const issue = async (amount: number) =>
      (await run<{ creditNoteIssue: { creditNote: { number: string; tax: { amount: string } } | null; errors: Errors } }>(
        "mutation($id: ID!, $amount: MoneyInput!) { creditNoteIssue(invoiceId: $id, amount: $amount, reason: \"Late\") { creditNote { number tax { amount } } errors { code reason field } } }",
        { id, amount: usd(amount) },
      )).creditNoteIssue;
    expect((await issue(1_000)).errors).toEqual([{ code: "INVALID_TRANSITION", reason: null, field: null }]);
    await run("mutation($id: ID!) { invoiceIssue(id: $id) { errors { code } } }", { id });
    const first = await issue(4_000);
    expect(first.errors).toEqual([]);
    expect(Number(first.creditNote!.tax.amount)).toBeGreaterThan(0);
    expect(await invoiceOf(id)).toMatchObject({ status: "OPEN", balance: { amount: String(total - 4_000) } });
    expect((await issue(total - 4_000 + 1)).errors).toEqual([{ code: "VALIDATION", reason: "more_than_left", field: ["amount"] }]);
  });
});

describe("invoiceWriteOff in the mock", () => {
  it("ends an open invoice as not to be paid, and a later payment still marks it paid", async () => {
    const { invoices } = await run<{ invoices: { nodes: { id: string; status: string; version: number; allowedEvents: string[]; balance: { amount: string }; customer: { id: string } }[] } }>(
      "{ invoices(first: 200) { nodes { id status version allowedEvents balance { amount } customer { id } } } }",
    );
    const open = invoices.nodes.find((invoice) => invoice.status === "OPEN")!;
    expect(open.allowedEvents).toContain("written_off");
    expect(invoices.nodes.find((invoice) => invoice.status === "PAID")!.allowedEvents).not.toContain("written_off");
    const writeOff = async (reason: string, version = open.version) =>
      (await run<{ invoiceWriteOff: { invoice: { status: string }; errors: Errors } }>(
        "mutation($id: ID!, $reason: String!, $version: Int) { invoiceWriteOff(id: $id, reason: $reason, version: $version) { invoice { status } errors { code reason field } } }",
        { id: open.id, reason, version },
      )).invoiceWriteOff;
    expect((await writeOff(" ")).errors).toEqual([{ code: "GUARD_FAILED", reason: "reason_missing", field: null }]);
    expect((await writeOff("Moved away", open.version - 1)).errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
    expect(await writeOff("Moved away")).toEqual({ invoice: { status: "UNCOLLECTIBLE" }, errors: [] });
    expect((await writeOff("Again", open.version + 1)).errors).toEqual([{ code: "INVALID_TRANSITION", reason: null, field: null }]);

    const balance = Number(open.balance.amount);
    await run("mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { errors { code } } }", {
      input: { customerId: open.customer.id, method: "CASH", amount: usd(balance), allocations: [{ invoiceId: open.id, amount: usd(balance) }] },
    });
    expect((await invoiceOf(open.id)).status).toBe("PAID");
  });
});

describe("the money of a fresh invoice (PILOT-F5 part 2)", () => {
  it("answers what the invoice and payment pages ask", async () => {
    const { freshInvoice } = await import("./fresh");
    const fresh = freshInvoice(storeOf(mockSession("alpha", "Owner")!.tenantId), { status: "PAID" });
    const { invoice } = await run<{ invoice: { creditNotes: unknown[]; customer: { credit: { amount: string } }; payments: { refunds: unknown[] }[] } }>(
      "query($id: ID!) { invoice(id: $id) { creditNotes { id } customer { credit { amount } } payments { id version refunds { id } } } }",
      { id: fresh.id },
    );
    expect(invoice.creditNotes).toEqual([]);
    expect(invoice.payments[0].refunds).toEqual([]);
    expect(invoice.customer.credit.amount).toMatch(/^\d+$/);
    const { payment } = await run<{ payment: { refunds: unknown[]; refunded: { amount: string } } }>("query($id: ID!) { payment(id: $id) { refunds { id } refunded { amount } customer { credit { amount } } } }", {
      id: fresh.paymentId,
    });
    expect(payment.refunds).toEqual([]);
  });
});
