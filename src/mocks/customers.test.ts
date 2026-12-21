import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock, storeOf } from "./api";
import { TENANTS } from "./fixtures";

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

// #244: as the server, money taken for an order lowers the balance until it is on an invoice, and visits are on the timeline.
describe("customers mock, with an order in progress", () => {
  it("owes less by the money taken for the order, and shows its visit on the timeline", async () => {
    const { orders } = await run<{ orders: { nodes: { id: string; number: string; balance: { amount: string }; customer: { id: string } }[] } }>(
      "{ orders(filter: { status: [IN_PROGRESS] }) { nodes { id number balance { amount } customer { id } } } }",
    );
    const order = orders.nodes.find((node) => BigInt(node.balance.amount) > BigInt(1_000))!;
    const customerId = order.customer.id;
    const shown = () =>
      run<{ customer: { balance: { amount: string } }; customerTimeline: { nodes: { title: string; subject: { type: string } }[] } }>(
        "query($id: ID!) { customer(id: $id) { balance { amount } } customerTimeline(customerId: $id, first: 100) { nodes { title subject { type } } } }",
        { id: customerId },
      );
    const before = await shown();
    const visits = before.customerTimeline.nodes.filter((node) => node.subject.type === "APPOINTMENT").map((node) => node.title);
    expect(visits).toContain(`Visit for order ${order.number} booked`);
    expect(visits).toContain(`Visit for order ${order.number}: In progress`);
    const RECORD = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { errors { code } } }";
    expect((await run<{ paymentRecordOffline: { errors: unknown[] } }>(RECORD, { input: { customerId, method: "CASH", amount: usd(1_000), allocations: [], orderId: order.id } })).paymentRecordOffline.errors).toEqual([]);
    expect(BigInt((await shown()).customer.balance.amount)).toBe(BigInt(before.customer.balance.amount) - BigInt(1_000));
  });
});

describe("customers mock, archiving (#124)", () => {
  it("keeps a customer with a completed order or a draft invoice, as the server", async () => {
    const store = storeOf(TENANTS[0].id);
    const order = store.all("SalesOrder")[0];
    const customerId = (order.customer as { id: string }).id;
    for (const other of store.all("SalesOrder")) if ((other.customer as { id: string }).id === customerId) other.status = "CLOSED";
    order.status = "COMPLETED";
    const ARCHIVE = "mutation($id: ID!) { customerArchive(id: $id) { errors { code reason } } }";
    const archive = async () => (await run<{ customerArchive: { errors: { code: string; reason: string }[] } }>(ARCHIVE, { id: customerId })).customerArchive.errors;
    expect(await archive()).toEqual([{ code: "GUARD_FAILED", reason: "customer_in_use" }]);
    order.status = "CLOSED";
    store.put({ __typename: "Invoice", id: crypto.randomUUID(), status: "DRAFT", customer: { __ref: "Customer", id: customerId } });
    expect(await archive()).toEqual([{ code: "GUARD_FAILED", reason: "customer_in_use" }]);
  });
});

// MVP walk (#357): the example customers show what they paid and what they owe from the first page load, not only
// after a payment is recorded. Before, every example customer showed "Total spent $0.00" and a balance of $0.00.
describe("customers mock, from the start", () => {
  it("shows for each example customer the payments kept and the open invoices, as the server counts them", async () => {
    const { customers } = await run<{ customers: { nodes: { id: string; displayName: string; lifetimeValue: { amount: string }; balance: { amount: string } }[] } }>(
      "{ customers(first: 50) { nodes { id displayName lifetimeValue { amount } balance { amount } } } }",
    );
    const { payments } = await run<{ payments: { nodes: { status: string; amount: { amount: string }; unallocated: { amount: string }; order: { id: string } | null; customer: { id: string } }[] } }>(
      "{ payments(first: 200) { nodes { status amount { amount } unallocated { amount } order { id } customer { id } } } }",
    );
    const { invoices } = await run<{ invoices: { nodes: { status: string; balance: { amount: string }; customer: { id: string } }[] } }>(
      "{ invoices(first: 200) { nodes { status balance { amount } customer { id } } } }",
    );
    const sum = (values: string[]) => values.reduce((total, value) => total + BigInt(value), BigInt(0)).toString();
    const kept = (id: string) => payments.nodes.filter((payment) => payment.customer.id === id && payment.status === "SUCCEEDED");
    let paying = 0;
    for (const customer of customers.nodes) {
      const paid = sum(kept(customer.id).map((payment) => payment.amount.amount));
      const open = invoices.nodes.filter((invoice) => invoice.customer.id === customer.id && ["OPEN", "PARTIALLY_PAID"].includes(invoice.status));
      const owed = BigInt(sum(open.map((invoice) => invoice.balance.amount))) - BigInt(sum(kept(customer.id).filter((payment) => payment.order).map((payment) => payment.unallocated.amount)));
      expect(customer.lifetimeValue.amount, customer.displayName).toBe(paid);
      expect(customer.balance.amount, customer.displayName).toBe(owed.toString());
      if (paid !== "0") paying += 1;
    }
    // The fixtures have kept payments, so the check above is not only of zeros.
    expect(paying).toBeGreaterThan(0);
  });
});

describe("customers mock, merge (PILOT-B9)", () => {
  it("moves the invoices and payments, adds the balances, and hides the source", async () => {
    type Customers = { customers: { nodes: { id: string; displayName: string; balance: { amount: string } }[] } };
    const before = await run<Customers>("{ customers(first: 200) { nodes { id displayName balance { amount } } } }");
    const [target, source] = before.customers.nodes.filter((customer) => customer.balance.amount !== "0");
    const { customerMerge } = await run<{ customerMerge: { customer: { id: string; balance: { amount: string } }; errors: unknown[] } }>(
      "mutation($sourceId: ID!, $targetId: ID!) { customerMerge(sourceId: $sourceId, targetId: $targetId) { customer { id balance { amount } } errors { code } } }",
      { sourceId: source.id, targetId: target.id },
    );
    expect(customerMerge.errors).toEqual([]);
    expect(BigInt(customerMerge.customer.balance.amount)).toBe(BigInt(target.balance.amount) + BigInt(source.balance.amount));
    const after = await run<Customers>("{ customers(first: 200) { nodes { id displayName balance { amount } } } }");
    expect(after.customers.nodes.map((customer) => customer.id)).not.toContain(source.id);
    const again = await run<{ customerMerge: { errors: { code: string; reason: string }[] } }>(
      "mutation($sourceId: ID!, $targetId: ID!) { customerMerge(sourceId: $sourceId, targetId: $targetId) { errors { code reason } } }",
      { sourceId: source.id, targetId: target.id },
    );
    expect(again.customerMerge.errors).toEqual([{ code: "GUARD_FAILED", reason: "customer_merged" }]);
  });
});
