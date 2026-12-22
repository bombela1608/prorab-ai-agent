import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import { createdWith } from "../../../test/history";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { createDatabase } from "@/platform/db";

// PILOT-B4, fourth part (#415): the limits of quotes on the lines of orders and invoices, and the lines of an order from
// a quote. Done when 3 is in quotes.test.ts; this is Done when 11.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const ORDER = "id version status total { amount } lines { id quantity unitPrice { amount } discount { amount } }";
const CREATE = `mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { ${ORDER} } errors { code reason field } } }`;
const UPDATE = `mutation($id: ID!, $input: SalesOrderInput!) { orderUpdate(id: $id, input: $input) { salesOrder { ${ORDER} } errors { code reason field } } }`;
const INVOICE = "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } errors { code reason field } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";

let company: { id: string; slug: string };
let founder: TestLogin;
const logins: Record<string, TestLogin> = {};
let locationId: string;
let drain: string;
const customers: Record<string, string> = {};

const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });
const run = (query: string, variables: Record<string, unknown>, login: TestLogin = founder) => staff(company.slug, login.cookie, query, variables);
const line = (unitPrice: number, extra: Record<string, unknown> = {}) => ({ catalogItemId: drain, quantity: "1", unitPrice: usd(unitPrice), fulfilment: "APPOINTMENT", ...extra });

async function create(login: TestLogin, lines: unknown[]) {
  const answer = await run(CREATE, { input: { customerId: customers[login.fullName] ?? customers.founder, locationId, lines } }, login);
  expect(answer.errors).toBeUndefined();
  return answer.data!.orderCreate as { salesOrder: { id: string; lines: { id: string }[] } | null; errors: { code: string; reason: string | null }[] };
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Lina Limits");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  for (const [name, role] of [["ops", "operations"], ["sam", "specialist"], ["fin", "finance"]]) {
    logins[name] = await createLogin(owner, `${name} Limits`);
    await addMember(owner, company.id, logins[name], role);
  }
  drain = (await run(SERVICE, { input: { kind: "SERVICE", name: "Drain cleaning", unit: "visit", durationMinutes: 60, price: usd(10_000) } })).data!.catalogItemSave.catalogItem.id;
  customers.founder = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Maria Perez" } })).data!.customerSave.customer.id;
  customers[logins.sam.fullName] = (await run(CUSTOMER, { input: { kind: "PERSON", displayName: "Customer of Sam" } }, logins.sam)).data!.customerSave.customer.id;
});

describe("limits on orders and invoices", () => {
  // Done when 11, first part: a specialist who lowers a unit price on an order.
  it("refuses a lower price of a specialist on an order with APPROVAL_REQUIRED, and keeps the list price free", async () => {
    expect((await create(logins.sam, [line(10_000)])).errors).toEqual([]);
    expect((await create(logins.sam, [line(9_900)])).errors).toEqual([{ code: "APPROVAL_REQUIRED", reason: "above_limit", field: ["input", "lines"] }]);
    expect((await create(logins.sam, [line(10_000, { discount: usd(100) })])).errors[0].code).toBe("APPROVAL_REQUIRED");
  });

  it("lets operations give up to 10% on an order, and the owner any discount", async () => {
    expect((await create(logins.ops, [line(9_000)])).errors).toEqual([]);
    expect((await create(logins.ops, [line(8_900)])).errors[0].code).toBe("APPROVAL_REQUIRED");
    expect((await create(founder, [line(1_000)])).errors).toEqual([]);
  });

  it("checks only the lines a person changes on an order", async () => {
    const made = (await create(founder, [line(5_000)])).salesOrder!;
    const kept = { id: made.lines[0].id, catalogItemId: drain, quantity: "1", fulfilment: "APPOINTMENT" };
    const more = await run(UPDATE, { id: made.id, input: { customerId: customers.founder, locationId, lines: [kept, line(10_000)] } }, logins.ops);
    expect(more.data!.orderUpdate.errors).toEqual([]);
    const lower = await run(UPDATE, { id: made.id, input: { customerId: customers.founder, locationId, lines: [{ ...kept, unitPrice: usd(4_000) }] } }, logins.ops);
    expect(lower.data!.orderUpdate.errors[0].code).toBe("APPROVAL_REQUIRED");
  });

  // Done when 11, second part: a line of an order from a quote changes only with quote.approve.
  it("refuses a specialist who changes a line of an order from a quote, and lets operations change it", async () => {
    const made = (await create(logins.sam, [line(10_000)])).salesOrder!;
    const quoteId = crypto.randomUUID();
    const quote = await createdWith(owner, { tenantId: company.id, entityType: "quote", id: quoteId, status: "accepted" }, owner.quote.create({
      data: { id: quoteId, tenantId: company.id, number: "Q-900", customerId: customers[logins.sam.fullName], locationId, status: "accepted", validUntil: new Date(), subtotal: BigInt(10_000), taxTotal: BigInt(0), total: BigInt(10_000), currency: "USD", createdByType: "member" },
    }));
    await owner.salesOrder.update({ where: { id: made.id }, data: { quoteId: quote.id } });
    const input = { customerId: customers[logins.sam.fullName], locationId, lines: [{ id: made.lines[0].id, catalogItemId: drain, quantity: "2", fulfilment: "APPOINTMENT" }] };
    const refused = await run(UPDATE, { id: made.id, input }, logins.sam);
    expect(refused.data!.orderUpdate.errors).toEqual([{ code: "FORBIDDEN", reason: "from_quote", field: ["input", "lines"] }]);
    expect((await run(UPDATE, { id: made.id, input }, logins.ops)).data!.orderUpdate.errors).toEqual([]);
  });

  it("refuses a lower price of finance on an invoice, and lets the owner give it", async () => {
    const standalone = (lines: unknown[]) => ({ input: { customerId: customers.founder, kind: "STANDALONE", lines } });
    const priced = (price: number) => [{ catalogItemId: drain, quantity: "1", unitPrice: usd(price) }];
    expect((await run(INVOICE, standalone(priced(10_000)), logins.fin)).data!.invoiceSave.errors).toEqual([]);
    expect((await run(INVOICE, standalone(priced(9_500)), logins.fin)).data!.invoiceSave.errors[0].code).toBe("APPROVAL_REQUIRED");
    expect((await run(INVOICE, standalone([{ description: "Haul away", quantity: "1", unitPrice: usd(3_000) }]), logins.fin)).data!.invoiceSave.errors).toEqual([]);
    expect((await run(INVOICE, standalone(priced(9_500)))).data!.invoiceSave.errors).toEqual([]);
  });

  // Review of #508: the total an owner agreed on an order is no new total for the person who bills it.
  it("lets operations invoice an order of the owner above their total, and checks only a total that rises above it", async () => {
    const made = (await create(founder, [line(10_000, { quantity: "150" })])).salesOrder!;
    // Operations bills only where the company lets it: the system role has no invoice.manage.
    const operations = await owner.role.findFirstOrThrow({ where: { tenantId: company.id, key: "operations" } });
    await owner.rolePermission.create({ data: { id: crypto.randomUUID(), tenantId: company.id, roleId: operations.id, permission: "invoice.manage", scope: "all" } });
    // Confirming needs a visit, which this test does not need: an order is billed from its confirmation on.
    await owner.salesOrder.update({ where: { id: made.id }, data: { status: "confirmed" } });
    const invoice = (lines: unknown[]) => ({ input: { customerId: customers.founder, orderId: made.id, kind: "FINAL", lines } });
    const billed = { orderLineId: made.lines[0].id, quantity: "150" };
    const higher = await run(INVOICE, invoice([billed, { description: "Haul away", quantity: "1", unitPrice: usd(3_000) }]), logins.ops);
    expect(higher.data!.invoiceSave.errors[0].code).toBe("APPROVAL_REQUIRED");
    expect((await run(INVOICE, invoice([billed]), logins.ops)).data!.invoiceSave.errors).toEqual([]);
  });
});
