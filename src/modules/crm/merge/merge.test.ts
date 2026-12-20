import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { CREATED_EVENT, INVOICE, PAYMENT, SALES_ORDER } from "@/platform/transitions";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";
import { MERGED_TABLES, MOVED_TABLES } from "./tables";

// PILOT-B9, customerMerge, through the staff GraphQL endpoint. Done when 3: after merging two customers with orders and
// payments, the balance of the target is the sum of both.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const MERGE = "mutation($sourceId: ID!, $targetId: ID!) { customerMerge(sourceId: $sourceId, targetId: $targetId) { customer { id balance { amount } } errors { code reason field } } }";
const CUSTOMER = "query($id: ID!) { customer(id: $id) { id balance { amount } mergedInto { id } contacts { kind value isPrimary } } }";

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let number = 0;
const run = (query: string, variables: Record<string, unknown> = {}, login = founder) => staff(company.slug, login.cookie, query, variables);

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Mara Merge");
  company = await createStaffCompany(owner, founder);
  specialist = await createLogin(owner, "Sid Specialist");
  await addMember(owner, company.id, specialist, "specialist");
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
});

/** Each record with a status starts with one "created" entry of its history. */
async function created(machine: string, entityId: string, toState: string) {
  await owner.stateTransition.create({ data: { id: newId(), tenantId: company.id, entityType: machine, entityId, event: CREATED_EVENT, toState, actorType: "system", eventId: newId(), occurredAt: new Date() } });
}

async function customer(displayName: string) {
  const id = newId();
  await owner.customer.create({ data: { id, tenantId: company.id, kind: "person", displayName } });
  return id;
}

async function order(customerId: string) {
  const id = newId();
  number += 1;
  await owner.salesOrder.create({ data: { id, tenantId: company.id, number: `SO-M${number}`, customerId, locationId, status: "confirmed", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member" } });
  await created(SALES_ORDER.machine, id, SALES_ORDER.initial);
  return id;
}

async function invoice(customerId: string, status: string, balance: number, orderId: string | null = null) {
  const id = newId();
  number += 1;
  await owner.invoice.create({
    data: { id, tenantId: company.id, number: `INV-M${number}`, customerId, orderId, kind: "standalone", status, issuedAt: new Date(), dueAt: new Date(), subtotal: BigInt(balance), taxTotal: BigInt(0), total: BigInt(balance), balance: BigInt(balance), currency: "USD" },
  });
  await created(INVOICE.machine, id, INVOICE.initial);
  return id;
}

async function payment(customerId: string, amount: number, orderId: string | null = null) {
  const id = newId();
  await owner.payment.create({ data: { id, tenantId: company.id, customerId, orderId, method: "cash", status: "succeeded", amount: BigInt(amount), currency: "USD", receivedOn: new Date(), idempotencyKey: newId() } });
  await created(PAYMENT.machine, id, PAYMENT.initial);
}

const contact = (customerId: string, kind: string, value: string, isPrimary: boolean, bouncedAt: Date | null = null) =>
  owner.customerContact.create({ data: { id: newId(), tenantId: company.id, customerId, kind, value, valueNormalized: value.toLowerCase(), isPrimary, bouncedAt } });

describe("the list of tables", () => {
  it("names every table with a customer_id, so a new one cannot be left behind by a merge", async () => {
    const rows = await owner.$queryRaw<{ table_name: string }[]>`select distinct table_name from information_schema.columns where table_schema = 'public' and column_name = 'customer_id'`;
    expect(rows.map((row) => row.table_name).sort()).toEqual([...MOVED_TABLES, ...MERGED_TABLES].sort());
  });
});

describe("customerMerge", () => {
  it("gives the target the balance of both, and moves the records of the source (done when 3)", async () => {
    const target = await customer("Tom Target");
    const source = await customer("Sam Source");
    const targetOrder = await order(target);
    await invoice(target, "open", 30_000, targetOrder);
    await payment(target, 2_500, targetOrder);
    const sourceOrder = await order(source);
    const sourceInvoice = await invoice(source, "partially_paid", 4_000, sourceOrder);
    await payment(source, 1_000, sourceOrder);
    await invoice(source, "paid", 0);
    const author = (await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, userId: founder.userId } })).id;
    const said = new Date("2026-12-02T10:00:00Z");
    await owner.note.create({ data: { id: newId(), tenantId: company.id, subjectType: "customer", subjectId: source, authorMembershipId: author, body: "Gate code 1234.", createdAt: said } });
    const task = newId();
    await owner.task.create({ data: { id: task, tenantId: company.id, subjectType: "customer", subjectId: source, title: "Call back", createdByType: "member", createdById: author } });
    const before = await Promise.all([target, source].map(async (id) => BigInt((await run(CUSTOMER, { id })).data!.customer.balance.amount)));
    expect(before).toEqual([BigInt(27_500), BigInt(3_000)]);

    const answer = await run(MERGE, { sourceId: source, targetId: target });
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.customerMerge).toEqual({ customer: { id: target, balance: { amount: "30500" } }, errors: [] });
    expect(BigInt(answer.data!.customerMerge.customer.balance.amount)).toBe(before[0] + before[1]);

    expect(await owner.salesOrder.count({ where: { tenantId: company.id, customerId: source } })).toBe(0);
    expect(await owner.salesOrder.count({ where: { tenantId: company.id, customerId: target } })).toBe(2);
    expect(await owner.payment.count({ where: { tenantId: company.id, customerId: target } })).toBe(2);
    // The signed link the source was sent ends.
    expect((await owner.invoice.findUniqueOrThrow({ where: { id: sourceInvoice } })).linkVersion).toBe(2);

    const merged = (await run(CUSTOMER, { id: source })).data!.customer;
    expect(merged.mergedInto).toEqual({ id: target });
    expect((await owner.customer.findUniqueOrThrow({ where: { id: source } })).archivedAt).not.toBeNull();
    const notes = await owner.note.findMany({ where: { tenantId: company.id, subjectType: "customer", subjectId: target }, orderBy: { createdAt: "asc" } });
    expect(notes.map((note) => [note.body, note.authorMembershipId])).toEqual([["Gate code 1234.", author], ["Merged from Sam Source.", author]]);
    expect(notes[0].createdAt).toEqual(said);
    expect((await owner.task.findUniqueOrThrow({ where: { id: task } })).subjectId).toBe(target);
  });

  it("keeps a shared contact once, marked if it came back, and lets a refusal win over an allowance", async () => {
    const target = await customer("Tina Twice");
    const source = await customer("Tina Twice");
    const bounced = new Date("2026-12-01T00:00:00Z");
    await contact(target, "email", "tina@example.com", true);
    await contact(source, "email", "tina@example.com", true, bounced);
    await contact(target, "phone", "+14155550101", true);
    await contact(source, "phone", "+14155550102", true);
    await owner.notificationPreference.create({ data: { id: newId(), tenantId: company.id, customerId: target, topic: "invoice_reminder", channels: ["email", "sms"] } });
    await owner.notificationPreference.create({ data: { id: newId(), tenantId: company.id, customerId: source, topic: "invoice_reminder", channels: ["email"] } });
    await owner.notificationPreference.create({ data: { id: newId(), tenantId: company.id, customerId: source, topic: "visit_reminder", channels: ["sms"] } });

    const answer = await run(MERGE, { sourceId: source, targetId: target });
    expect(answer.data!.customerMerge.errors).toEqual([]);

    const contacts = await owner.customerContact.findMany({ where: { tenantId: company.id, customerId: target }, orderBy: { value: "asc" } });
    expect(contacts.map((row) => [row.value, row.isPrimary, row.bouncedAt?.toISOString() ?? null])).toEqual([
      ["+14155550101", true, null],
      ["+14155550102", false, null],
      ["tina@example.com", true, bounced.toISOString()],
    ]);
    const choices = await owner.notificationPreference.findMany({ where: { tenantId: company.id, customerId: { in: [target, source] } }, orderBy: { topic: "asc" } });
    expect(choices.map((row) => [row.customerId, row.topic, row.channels])).toEqual([
      [target, "invoice_reminder", ["email"]],
      [target, "visit_reminder", ["sms"]],
    ]);
    // The same name leaves no note.
    expect(await owner.note.count({ where: { tenantId: company.id, subjectId: target } })).toBe(0);
  });

  it("is refused for the range own, for one customer twice, and for a customer merged already", async () => {
    const target = await customer("Rita Range");
    const source = await customer("Rob Range");
    const own = await run(MERGE, { sourceId: source, targetId: target }, specialist);
    expect(own.data!.customerMerge.errors.map((error: { code: string }) => error.code)).toEqual(["FORBIDDEN"]);
    expect(await owner.customer.count({ where: { id: source, mergedIntoId: null } })).toBe(1);

    const same = await run(MERGE, { sourceId: target, targetId: target });
    expect(same.data!.customerMerge.errors).toEqual([{ code: "VALIDATION", reason: "same_customer", field: ["targetId"] }]);

    expect((await run(MERGE, { sourceId: source, targetId: target })).data!.customerMerge.errors).toEqual([]);
    const again = await run(MERGE, { sourceId: source, targetId: target });
    expect(again.data!.customerMerge.errors).toEqual([{ code: "GUARD_FAILED", reason: "customer_merged", field: null }]);
    const into = await run(MERGE, { sourceId: target, targetId: source });
    expect(into.data!.customerMerge.errors.map((error: { reason: string }) => error.reason)).toEqual(["customer_merged"]);
  });
});
