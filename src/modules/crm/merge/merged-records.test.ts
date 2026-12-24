import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";

// #557 (PILOT-B9): a form opened before a merge cannot put a new order, quote, invoice, payment or lead on the customer
// that was merged away. Each is refused with GUARD_FAILED `customer_merged`, naming the customer that stays.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const ERRORS = "errors { code reason field details }";
const MERGE = `mutation($sourceId: ID!, $targetId: ID!) { customerMerge(sourceId: $sourceId, targetId: $targetId) { ${ERRORS} } }`;
const ORDER = `mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id } ${ERRORS} } }`;
const QUOTE = `mutation($input: QuoteInput!) { quoteSave(input: $input) { quote { id } ${ERRORS} } }`;
const INVOICE = `mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } ${ERRORS} } }`;
const PAYMENT = `mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } ${ERRORS} } }`;
const LEAD = `mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } ${ERRORS} } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let sourceId: string;
let target: { id: string; name: string };
const run = (query: string, variables: Record<string, unknown> = {}) => staff(company.slug, founder.cookie, query, variables);
const money = (amount: string) => ({ amount, currency: "USD" });

async function customer(displayName: string) {
  const id = newId();
  await owner.customer.create({ data: { id, tenantId: company.id, kind: "person", displayName } });
  return id;
}

async function merge(from: string, into: string) {
  expect((await run(MERGE, { sourceId: from, targetId: into })).data!.customerMerge.errors).toEqual([]);
}

/** The refusal for the merged customer, among the errors of a payload. */
const merged = (into: { id: string; name: string }) => ({
  code: "GUARD_FAILED",
  reason: "customer_merged",
  field: ["input", "customerId"],
  details: { mergedIntoId: into.id, customer: into.name },
});

beforeAll(async () => {
  founder = await createLogin(owner, "Mia Merged");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  target = { id: await customer("Tina Target"), name: "Tina Target" };
  sourceId = await customer("Seth Source");
  await merge(sourceId, target.id);
});

afterAll(async () => {
  await owner.$disconnect();
});

describe("a customer merged into another one", () => {
  it("gets no new order", async () => {
    const answer = await run(ORDER, { input: { customerId: sourceId, locationId, lines: [{ description: "Repair", quantity: "1", unitPrice: money("10000"), fulfilment: "APPOINTMENT" }] } });
    expect(answer.data!.orderCreate.salesOrder).toBeNull();
    // A line without a service is refused too; the merge is named among the reasons.
    expect(answer.data!.orderCreate.errors).toContainEqual(merged(target));
  });

  it("gets no new quote", async () => {
    const answer = await run(QUOTE, { input: { customerId: sourceId, locationId, lines: [{ description: "Repair", quantity: "1", unitPrice: money("10000") }] } });
    expect(answer.data!.quoteSave.quote).toBeNull();
    // A line without a service is refused too; the merge is named among the reasons.
    expect(answer.data!.quoteSave.errors).toContainEqual(merged(target));
  });

  it("gets no new invoice", async () => {
    const answer = await run(INVOICE, { input: { customerId: sourceId, kind: "STANDALONE", lines: [{ description: "Repair", quantity: "1", unitPrice: money("10000") }] } });
    expect(answer.data!.invoiceSave).toEqual({ invoice: null, errors: [merged(target)] });
  });

  it("gets no new payment", async () => {
    const answer = await run(PAYMENT, { input: { customerId: sourceId, method: "CASH", amount: money("5000"), allocations: [] } });
    expect(answer.data!.paymentRecordOffline.payment).toBeNull();
    // Money without an invoice or order is refused too; the merge is named among the reasons.
    expect(answer.data!.paymentRecordOffline.errors).toContainEqual(merged(target));
  });

  it("gets no new lead, and a lead names the customer at the end of a chain of merges", async () => {
    const sources = (await run("{ leadSources { id name } }")).data!.leadSources as { id: string; name: string }[];
    const input = { sourceId: sources[0].id, customerId: sourceId, contactName: "Seth", need: "Leaking tap" };
    expect((await run(LEAD, { input })).data!.leadSave).toEqual({ lead: null, errors: [merged(target)] });

    const last = { id: await customer("Lena Last"), name: "Lena Last" };
    await merge(target.id, last.id);
    expect((await run(LEAD, { input })).data!.leadSave).toEqual({ lead: null, errors: [merged(last)] });
  });
});
