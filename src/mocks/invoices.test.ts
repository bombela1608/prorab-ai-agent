import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

// #357: the mock gives the money of an invoice as the server does: subtotal, discounts, tax of each rate, paid.

async function run<Data>(query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
type Totals = {
  id: string;
  status: string;
  subtotal: { amount: string };
  discount: { amount: string };
  tax: { amount: string };
  taxes: { rate: string; amount: { amount: string } }[];
  total: { amount: string };
  paid: { amount: string };
  balance: { amount: string };
  lines: { total: { amount: string }; discount: { amount: string } | null }[];
};
const FIELDS = "id status subtotal { amount } discount { amount } tax { amount } taxes { rate amount { amount } } total { amount } paid { amount } balance { amount } lines { total { amount } discount { amount } }";
const sum = (values: string[]) => values.reduce((total, value) => total + BigInt(value), BigInt(0)).toString();

beforeEach(() => resetMock());

describe("invoices mock, money", () => {
  it("adds up on every example invoice: lines to subtotal, taxes to tax, subtotal and tax to total, paid and balance to total", async () => {
    const { invoices } = await run<{ invoices: { nodes: Totals[] } }>(`{ invoices(first: 200) { nodes { ${FIELDS} } } }`);
    expect(invoices.nodes.length).toBeGreaterThan(0);
    for (const invoice of invoices.nodes) {
      expect(invoice.subtotal.amount, invoice.id).toBe(sum(invoice.lines.map((line) => line.total.amount)));
      expect(invoice.discount.amount, invoice.id).toBe(sum(invoice.lines.map((line) => line.discount?.amount ?? "0")));
      expect(invoice.tax.amount, invoice.id).toBe(sum(invoice.taxes.map((entry) => entry.amount.amount)));
      expect(sum([invoice.subtotal.amount, invoice.tax.amount]), invoice.id).toBe(invoice.total.amount);
      const issued = !["DRAFT", "VOID"].includes(invoice.status);
      expect(invoice.paid.amount, invoice.id).toBe(issued ? (BigInt(invoice.total.amount) - BigInt(invoice.balance.amount)).toString() : "0");
    }
  });

  it("shows a discount and what a payment paid, after the invoice is issued", async () => {
    const { customers } = await run<{ customers: { nodes: { id: string }[] } }>("{ customers(first: 1) { nodes { id } } }");
    const customerId = customers.nodes[0].id;
    const { invoiceSave } = await run<{ invoiceSave: { invoice: Totals } }>(`mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { ${FIELDS} } } }`, {
      input: { customerId, kind: "STANDALONE", lines: [{ description: "Filter", quantity: "2", unitPrice: usd(2_500), discount: usd(500) }] },
    });
    const draft = invoiceSave.invoice;
    expect(draft).toMatchObject({ status: "DRAFT", subtotal: { amount: "4500" }, discount: { amount: "500" }, paid: { amount: "0" } });
    expect(draft.taxes).toHaveLength(1);
    await run("mutation($id: ID!) { invoiceIssue(id: $id) { errors { code } } }", { id: draft.id });
    await run("mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { errors { code } } }", {
      input: { customerId, method: "CASH", amount: usd(1_000), allocations: [{ invoiceId: draft.id, amount: usd(1_000) }] },
    });
    const { invoice } = await run<{ invoice: Totals }>(`query($id: ID!) { invoice(id: $id) { ${FIELDS} } }`, { id: draft.id });
    expect(invoice).toMatchObject({ status: "PARTIALLY_PAID", paid: { amount: "1000" } });
    expect(BigInt(invoice.balance.amount)).toBe(BigInt(invoice.total.amount) - BigInt(1_000));
  });
});
