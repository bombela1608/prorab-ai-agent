import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

// #233: the mock shows what a customer paid and their invoices and payments on the timeline, as the server does.

async function run<Data>(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

beforeEach(() => resetMock());

describe("customers mock, after a paid invoice", () => {
  it("counts the payments that are not taken back, and shows the invoice and payments on the timeline", async () => {
    const { customerSave } = await run<{ customerSave: { customer: { id: string } } }>("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", {
      input: { kind: "PERSON", displayName: "Carl Cash" },
    });
    const customerId = customerSave.customer.id;
    const { invoiceSave } = await run<{ invoiceSave: { invoice: { id: string } } }>("mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } } }", {
      input: { customerId, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: usd(10_000) }] },
    });
    const invoiceId = invoiceSave.invoice.id;
    const { invoiceIssue } = await run<{ invoiceIssue: { invoice: { number: string }; errors: unknown[] } }>("mutation($id: ID!) { invoiceIssue(id: $id) { invoice { number } errors { code } } }", { id: invoiceId });
    expect(invoiceIssue.errors).toEqual([]);
    const RECORD = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code } } }";
    const pay = (amount: number) => run<{ paymentRecordOffline: { payment: { id: string } } }>(RECORD, { input: { customerId, method: "CASH", amount: usd(amount), allocations: [{ invoiceId, amount: usd(amount) }] } });
    const first = await pay(4_000);
    await pay(6_000);
    await run("mutation($id: ID!) { paymentReturned(id: $id, reason: \"Bounced\") { errors { code } } }", { id: first.paymentRecordOffline.payment.id });
    const shown = await run<{ customer: { lifetimeValue: { amount: string } }; customerTimeline: { nodes: { title: string }[] } }>(
      "query($id: ID!) { customer(id: $id) { lifetimeValue { amount } } customerTimeline(customerId: $id) { nodes { title } } }",
      { id: customerId },
    );
    expect(shown.customer.lifetimeValue.amount).toBe("6000");
    expect(shown.customerTimeline.nodes.map((node) => node.title).sort()).toEqual(
      [`Invoice ${invoiceIssue.invoice.number} issued`, "Payment of $40.00 received", "Payment of $40.00 taken back", "Payment of $60.00 received"].sort(),
    );
  });
});
