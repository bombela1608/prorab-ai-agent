import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { APPOINTMENT, CONVERSATION, INVOICE, LEAD, PAYMENT, QUOTE, SALES_ORDER } from "@/platform/transitions";
import { createdWith } from "../../../../test/history";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";
import { MERGED_ACTION } from "./commands";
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

/** Each record with a status starts with one "created" entry of its history, written in the same transaction. */
async function created<T>(machine: string, entityId: string, toState: string, write: Prisma.PrismaPromise<T>) {
  return createdWith(owner, { tenantId: company.id, entityType: machine, id: entityId, status: toState }, write);
}

async function customer(displayName: string) {
  const id = newId();
  await owner.customer.create({ data: { id, tenantId: company.id, kind: "person", displayName } });
  return id;
}

async function order(customerId: string) {
  const id = newId();
  number += 1;
  await created(
    SALES_ORDER.machine,
    id,
    SALES_ORDER.initial,
    owner.salesOrder.create({ data: { id, tenantId: company.id, number: `SO-M${number}`, customerId, locationId, status: "confirmed", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member" } }),
  );
  return id;
}

async function invoice(customerId: string, status: string, balance: number, orderId: string | null = null) {
  const id = newId();
  number += 1;
  await created(
    INVOICE.machine,
    id,
    INVOICE.initial,
    owner.invoice.create({
      data: { id, tenantId: company.id, number: `INV-M${number}`, customerId, orderId, kind: "standalone", status, issuedAt: new Date(), dueAt: new Date(), subtotal: BigInt(balance), taxTotal: BigInt(0), total: BigInt(balance), balance: BigInt(balance), currency: "USD" },
    }),
  );
  return id;
}

async function payment(customerId: string, amount: number, orderId: string | null = null) {
  const id = newId();
  await created(
    PAYMENT.machine,
    id,
    PAYMENT.initial,
    owner.payment.create({ data: { id, tenantId: company.id, customerId, orderId, method: "cash", status: "succeeded", amount: BigInt(amount), currency: "USD", receivedOn: new Date(), idempotencyKey: newId() } }),
  );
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
    // One row of each other table that moves, and a file both customers have.
    const tenantId = company.id;
    await owner.customerAddress.create({ data: { id: newId(), tenantId, customerId: source, address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701", country: "US" } } });
    const leadSource = await owner.leadSource.findFirstOrThrow({ where: { tenantId } });
    const stage = await owner.pipelineStage.findFirstOrThrow({ where: { tenantId } });
    const lead = newId();
    await created(LEAD.machine, lead, LEAD.initial, owner.lead.create({ data: { id: lead, tenantId, sourceId: leadSource.id, stageId: stage.id, customerId: source, contactName: "Sam Source", currency: "USD" } }));
    await owner.priceList.create({ data: { id: newId(), tenantId, name: `Sam ${newId()}`, currency: "USD", customerId: source } });
    const quote = newId();
    number += 1;
    await created(QUOTE.machine, quote, QUOTE.initial, owner.quote.create({ data: { id: quote, tenantId, number: `Q-M${number}`, customerId: source, locationId, validUntil: new Date(), subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member" } }));
    const conversation = newId();
    await created(CONVERSATION.machine, conversation, CONVERSATION.initial, owner.conversation.create({ data: { id: conversation, tenantId, audience: "customer", customerId: source, lastMessageAt: new Date() } }));
    const visit = newId();
    const start = new Date(Date.now() + 86_400_000);
    await created(APPOINTMENT.machine, visit, APPOINTMENT.initial, owner.appointment.create({ data: { id: visit, tenantId, kind: "remote", status: "scheduled", startsAt: start, endsAt: new Date(start.getTime() + 3_600_000), locationId, orderId: sourceOrder } }));
    const file = newId();
    await owner.fileObject.create({ data: { id: file, tenantId, storageKey: `merge/${file}`, name: "plan.pdf", mimeType: "application/pdf", sizeBytes: BigInt(10), uploadedByType: "member" } });
    for (const subjectId of [target, source]) await owner.attachment.create({ data: { id: newId(), tenantId, fileId: file, subjectType: "customer", subjectId, addedByType: "member" } });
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
    for (const table of MOVED_TABLES) {
      const left = await owner.$queryRawUnsafe<{ count: bigint }[]>(`select count(*) from "${table}" where customer_id = $1::uuid`, source);
      expect([table, Number(left[0].count)]).toEqual([table, 0]);
    }
    expect((await owner.quote.findUniqueOrThrow({ where: { id: quote } })).linkVersion).toBe(2);
    expect((await owner.appointment.findUniqueOrThrow({ where: { id: visit } })).linkVersion).toBe(2);
    expect(await owner.attachment.count({ where: { tenantId, fileId: file } })).toBe(1);
    expect((await owner.attachment.findFirstOrThrow({ where: { tenantId, fileId: file } })).subjectId).toBe(target);

    // One audit entry says who merged what and how many rows moved.
    const entries = await owner.auditLog.findMany({ where: { tenantId, action: MERGED_ACTION, entityId: target } });
    expect(entries).toHaveLength(1);
    expect(entries[0].actorId).toBe(author);
    expect(entries[0].after).toMatchObject({
      sourceId: source,
      targetId: target,
      moved: { sales_order: 1, invoice: 2, payment: 1, customer_address: 1, lead: 1, price_list: 1, quote: 1, conversation: 1, task: 1, attachment: 0, attachment_duplicates: 1, note: 1, appointment_links: 1 },
    });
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
    // The audit entry keeps the contact and the choice that were dropped.
    const entry = await owner.auditLog.findFirstOrThrow({ where: { tenantId: company.id, action: MERGED_ACTION, entityId: target } });
    expect(entry.before).toMatchObject({
      sourceId: source,
      droppedContacts: [{ kind: "email", value: "tina@example.com", isPrimary: true, bouncedAt: bounced.toISOString() }],
      changedChoices: [{ topic: "invoice_reminder", source: ["email"], target: ["email", "sms"] }],
    });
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

  it("lets one of two merges at the same time win, and refuses the other", async () => {
    for (let round = 0; round < 3; round += 1) {
      // The same source into two targets: the rows must not end on one target while the source points to the other.
      const shared = await customer("Xavi Shared");
      const one = await customer("Yara One");
      const two = await customer("Zoe Two");
      await invoice(shared, "open", 1_000);
      const answers = await Promise.all([one, two].map((targetId) => run(MERGE, { sourceId: shared, targetId })));
      const reasons = answers.map((answer) => answer.data!.customerMerge.errors.map((error: { reason: string }) => error.reason));
      expect(reasons.sort()).toEqual([[], ["customer_merged"]]);
      const pointed = (await owner.customer.findUniqueOrThrow({ where: { id: shared } })).mergedIntoId;
      expect(await owner.invoice.count({ where: { tenantId: company.id, customerId: pointed! } })).toBe(1);

      // Two customers into each other: one stays active and holds the rows of both.
      const left = await customer("Ana Left");
      const right = await customer("Ben Right");
      const crossed = await Promise.all([run(MERGE, { sourceId: left, targetId: right }), run(MERGE, { sourceId: right, targetId: left })]);
      expect(crossed.map((answer) => answer.data!.customerMerge.errors.length).sort()).toEqual([0, 1]);
      const active = await owner.customer.findMany({ where: { id: { in: [left, right] }, mergedIntoId: null } });
      expect(active).toHaveLength(1);
    }
  });
});
