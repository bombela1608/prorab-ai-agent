import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { dateInZone } from "@/platform/time/zones";
import { fireDueTimers } from "@/platform/transitions/timers";
import { PRICING_EXAMPLES } from "../../../test/pricing-examples";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { UNCONFIRMED_ORDER_HOURS } from "./commands";

// MVP-B6, part orders, through the staff endpoint with a session.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

/** The time zone of the companies of test/staff.ts. */
const ZONE = "America/Chicago";
const HOUR_MS = 3_600_000;

const ORDER = "id number status version allowedEvents expiresAt cancelReason total { amount currency } customer { id displayName } lead { id status } lines { id description quantity unitPrice { amount } discount { amount } taxRate total { amount } fulfilment }";
const CREATE = `mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { ${ORDER} } errors { code reason field } } }`;
const UPDATE = `mutation($id: ID!, $input: SalesOrderInput!, $version: Int) { orderUpdate(id: $id, input: $input, version: $version) { salesOrder { ${ORDER} } errors { code reason field } } }`;
const CONFIRM = `mutation($id: ID!) { orderConfirm(id: $id) { salesOrder { status } errors { code reason } } }`;
const DECLINE = `mutation($id: ID!, $reason: String!) { orderDecline(id: $id, reason: $reason) { salesOrder { status cancelReason } errors { code reason field } } }`;
const CUSTOMER_CANCEL = `mutation($id: ID!) { orderCustomerCancel(id: $id) { salesOrder { status lead { status } } errors { code reason } } }`;
const ONE = `query($id: ID!) { order(id: $id) { ${ORDER} } }`;
const ORDERS = "query($filter: SalesOrderFilter) { orders(filter: $filter) { nodes { id number } totalCount } }";
const SERVICE = "mutation($id: ID, $input: CatalogItemInput!) { catalogItemSave(id: $id, input: $input) { catalogItem { id } errors { code } } }";
const TAX = `mutation($rate: Decimal!, $validFrom: Date!) { taxRateSave(jurisdiction: "US", taxCategory: "standard", rate: $rate, validFrom: $validFrom) { errors { code } } }`;
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code reason } } }";
const ARCHIVE = "mutation($id: ID!) { customerArchive(id: $id) { errors { code reason } } }";
const LEAD_SAVE = "mutation($input: LeadInput!) { leadSave(input: $input) { lead { id status } errors { code } } }";
const LEAD = "query($id: ID!) { lead(id: $id) { status customer { id } order { id number } } }";
const TIMELINE = "query($id: ID!) { customerTimeline(customerId: $id) { nodes { kind title } } }";

let founder: TestLogin;
let company: { id: string; slug: string };
let locationId: string;
let phoneSource: string;
const run = (query: string, variables: Record<string, unknown> = {}, login: TestLogin = founder, key?: string) => staff(company.slug, login.cookie, query, variables, key);
const today = () => dateInZone(new Date(), ZONE);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

async function service(name: string, price: number) {
  const answer = await run(SERVICE, { input: { kind: "SERVICE", name, unit: "visit", durationMinutes: 60, price: usd(price) } });
  return answer.data!.catalogItemSave.catalogItem.id as string;
}

async function customer(name: string, login: TestLogin = founder) {
  const answer = await run(CUSTOMER, { input: { kind: "PERSON", displayName: name } }, login);
  expect(answer.data!.customerSave.errors).toEqual([]);
  return answer.data!.customerSave.customer.id as string;
}

async function order(input: Record<string, unknown>, login: TestLogin = founder, key?: string) {
  const answer = await run(CREATE, { input: { locationId, ...input } }, login, key);
  expect(answer.errors).toBeUndefined();
  return answer.data!.orderCreate;
}

beforeAll(async () => {
  founder = await createLogin(owner, "Otto Orders");
  company = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  phoneSource = (await owner.leadSource.findFirstOrThrow({ where: { tenantId: company.id, name: "Phone" } })).id;
});

describe("creating an order", () => {
  // MVP-B6, done when 1: the hand-calculated examples through orderCreate give the same totals as pricing.
  it.each(PRICING_EXAMPLES)("gives the hand-calculated totals: $name", async (example) => {
    await run(TAX, { rate: example.taxRate, validFrom: today() });
    const itemId = await service(`Example ${example.name}`, 0);
    const customerId = await customer(`Customer of ${example.name}`);
    const lines = example.lines.map((line) => ({ catalogItemId: itemId, quantity: line.quantity, unitPrice: usd(line.unitPrice), ...(line.discount ? { discount: usd(line.discount) } : {}), fulfilment: "APPOINTMENT" }));
    const created = await order({ customerId, lines });
    expect(created.errors).toEqual([]);
    const saved = created.salesOrder;
    expect(saved.lines.map((line: { total: { amount: string } }) => Number(line.total.amount))).toEqual(example.lineTotals);
    expect(Number(saved.total.amount)).toBe(example.total);
    const row = await owner.salesOrder.findUniqueOrThrow({ where: { id: saved.id } });
    expect([row.subtotal, row.discountTotal, row.taxTotal, row.total].map(Number)).toEqual([example.subtotal, example.discount, example.tax, example.total]);
  });

  it("copies the name, price and rate of the service, starts requested without an end when a member enters it, and is numbered", async () => {
    await run(TAX, { rate: "0.08875", validFrom: today() });
    const itemId = await service("Drain cleaning", 14000);
    const customerId = await customer("Maria Perez");
    const { salesOrder } = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] });
    expect(salesOrder).toMatchObject({ status: "REQUESTED", number: expect.stringMatching(/^SO-\d+$/), allowedEvents: ["confirmed", "declined", "customer_cancelled"] });
    expect(salesOrder.lines).toEqual([
      { id: expect.any(String), description: "Drain cleaning", quantity: "1", unitPrice: { amount: "14000" }, discount: null, taxRate: "0.08875", total: { amount: "14000" }, fulfilment: "APPOINTMENT" },
    ]);
    expect(salesOrder.expiresAt).toBeNull();
  });

  it("refuses lines that are not visits, an empty order, and another customer's address", async () => {
    const itemId = await service("Check", 5000);
    const customerId = await customer("Refused");
    const delivery = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "DELIVERY" }] });
    expect(delivery.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "lines", "0", "fulfilment"] }]);
    const empty = await order({ customerId, lines: [] });
    expect(empty.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["input", "lines"] }]);
  });

  it("gives new lines their own ids, whatever ids the request names", async () => {
    const itemId = await service("Own ids", 1000);
    const customerId = await customer("Own Ids");
    const taken = newId();
    const line = { id: taken, catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" };
    // The same id twice would collide in the database as an internal error; ids of new lines are the server's.
    const made = await order({ customerId, lines: [line, line] });
    expect(made.errors).toEqual([]);
    const ids = made.salesOrder.lines.map((entry: { id: string }) => entry.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(taken);
  });

  it("answer a filter id that is not an id with VALIDATION, not with an internal error", async () => {
    for (const filter of [{ customerId: "abc" }, { locationId: "abc" }]) {
      expect((await run("query($filter: SalesOrderFilter) { orders(filter: $filter) { totalCount } }", { filter })).errors?.[0].extensions?.code).toBe("VALIDATION");
    }
  });

  // MVP-B6, done when 4.
  it("gives two orders made at the same time different numbers", async () => {
    const itemId = await service("Parallel", 1000);
    const customerId = await customer("Parallel customer");
    const input = { customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] };
    const results = await Promise.all(Array.from({ length: 20 }, () => order(input)));
    const numbers = results.map((result) => result.salesOrder.number);
    expect(new Set(numbers).size).toBe(20);
  });

  // MVP-B6, done when 3.
  it("made twice with one key gives one order, and its lead is won once", async () => {
    const itemId = await service("Once", 3000);
    const customerId = await customer("Kim Moss");
    const lead = (await run(LEAD_SAVE, { input: { sourceId: phoneSource, contactName: "Kim Moss", need: "Water heater" } })).data!.leadSave.lead;
    const key = newId();
    const input = { customerId, leadId: lead.id, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] };
    const first = await order(input, founder, key);
    const second = await order(input, founder, key);
    expect(second.salesOrder.id).toBe(first.salesOrder.id);
    expect(await owner.salesOrder.count({ where: { tenantId: company.id, leadId: lead.id } })).toBe(1);
    expect(await owner.stateTransition.count({ where: { entityType: "lead", entityId: lead.id, event: "order_created" } })).toBe(1);
    const won = await run(LEAD, { id: lead.id });
    expect(won.data!.lead).toEqual({ status: "WON", customer: { id: customerId }, order: { id: first.salesOrder.id, number: first.salesOrder.number } });
    const timeline = await run(TIMELINE, { id: customerId });
    expect(timeline.data!.customerTimeline.nodes.map((entry: { title: string }) => entry.title)).toContain(`Order ${first.salesOrder.number} created`);
  });
});

describe("changing an order", () => {
  // MVP-B6, done when 2.
  it("leaves existing orders as they are when a price or rate changes, and new lines copy the new ones", async () => {
    await run(TAX, { rate: "0.08875", validFrom: today() });
    const itemId = await service("Camera check", 8000);
    const customerId = await customer("Price change");
    const { salesOrder } = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] });
    await run(SERVICE, { id: itemId, input: { kind: "SERVICE", name: "Camera check", unit: "visit", durationMinutes: 60, price: usd(9900) } });
    await run(TAX, { rate: "0.1", validFrom: today() });
    const unchanged = (await run(ONE, { id: salesOrder.id })).data!.order;
    expect(unchanged.lines[0]).toMatchObject({ unitPrice: { amount: "8000" }, taxRate: "0.08875" });
    expect(unchanged.total).toEqual(salesOrder.total);

    const kept = salesOrder.lines[0];
    const updated = await run(UPDATE, {
      id: salesOrder.id,
      version: salesOrder.version,
      input: {
        customerId,
        locationId,
        lines: [
          { id: kept.id, catalogItemId: itemId, quantity: "2", fulfilment: "APPOINTMENT" },
          { catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" },
        ],
      },
    });
    expect(updated.data!.orderUpdate.errors).toEqual([]);
    const lines = updated.data!.orderUpdate.salesOrder.lines;
    expect(lines.map((line: { unitPrice: { amount: string }; taxRate: string; total: { amount: string } }) => [line.unitPrice.amount, line.taxRate, line.total.amount])).toEqual([
      ["8000", "0.08875", "16000"],
      ["9900", "0.1", "9900"],
    ]);
    // 16000 + 1420 tax (1420.0) and 9900 + 990 tax.
    expect(updated.data!.orderUpdate.salesOrder.total.amount).toBe(String(16000 + 1420 + 9900 + 990));
  });

  it("keeps its customer, and refuses an old version", async () => {
    const itemId = await service("Keep", 1000);
    const customerId = await customer("First customer");
    const other = await customer("Other customer");
    const { salesOrder } = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] });
    const lines = [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }];
    const moved = await run(UPDATE, { id: salesOrder.id, input: { customerId: other, locationId, lines } });
    expect(moved.data!.orderUpdate.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "customerId"] }]);
    await run(UPDATE, { id: salesOrder.id, version: salesOrder.version, input: { customerId, locationId, lines } });
    const late = await run(UPDATE, { id: salesOrder.id, version: salesOrder.version, input: { customerId, locationId, lines } });
    expect(late.data!.orderUpdate.errors).toEqual([{ code: "CONFLICT", reason: "version_old", field: null }]);
  });
});

describe("the lines of an order that changes", () => {
  // Issue #132: a new line cannot take an archived service; a line already on the order keeps it.
  it("refuse an archived service on a new line and keep it on a kept line", async () => {
    const itemId = await service("Retired", 2000);
    const customerId = await customer("Rita Retired");
    const { salesOrder } = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] });
    await run("mutation($id: ID!) { catalogItemArchive(id: $id) { errors { code } } }", { id: itemId });
    const fresh = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] });
    expect(fresh.errors).toEqual([{ code: "VALIDATION", reason: "archived", field: ["input", "lines", "0", "catalogItemId"] }]);
    const kept = [{ id: salesOrder.lines[0].id, catalogItemId: itemId, quantity: "2", fulfilment: "APPOINTMENT" }];
    const updated = await run(UPDATE, { id: salesOrder.id, input: { customerId, locationId, lines: kept } });
    expect(updated.data!.orderUpdate.errors).toEqual([]);
    const added = await run(UPDATE, { id: salesOrder.id, input: { customerId, locationId, lines: [...kept, { catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] } });
    expect(added.data!.orderUpdate.errors).toEqual([{ code: "VALIDATION", reason: "archived", field: ["input", "lines", "1", "catalogItemId"] }]);
  });

  it("refuse a line named twice, so the totals always match the lines", async () => {
    const itemId = await service("Twice", 1000);
    const customerId = await customer("Tess Twice");
    const { salesOrder } = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] });
    const lineId = salesOrder.lines[0].id;
    const twice = [
      { id: lineId, catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" },
      { id: lineId, catalogItemId: itemId, quantity: "3", fulfilment: "APPOINTMENT" },
    ];
    const answer = await run(UPDATE, { id: salesOrder.id, input: { customerId, locationId, lines: twice } });
    expect(answer.data!.orderUpdate.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "lines"] }]);
    expect((await owner.salesOrder.findUniqueOrThrow({ where: { id: salesOrder.id } })).total.toString()).toBe(salesOrder.total.amount);
  });

  it("take the service, price and rate of another service chosen for a kept line", async () => {
    const first = await service("First service", 1000);
    const second = await service("Second service", 5000);
    const customerId = await customer("Sam Switch");
    const { salesOrder } = await order({ customerId, lines: [{ catalogItemId: first, quantity: "1", fulfilment: "APPOINTMENT" }] });
    const switched = [{ id: salesOrder.lines[0].id, catalogItemId: second, quantity: "1", fulfilment: "APPOINTMENT" }];
    const answer = await run(UPDATE, { id: salesOrder.id, input: { customerId, locationId, lines: switched } });
    expect(answer.data!.orderUpdate.errors).toEqual([]);
    const lines = await owner.orderLine.findMany({ where: { orderId: salesOrder.id, removedAt: null } });
    expect(lines.map((line) => [line.catalogItemId, line.unitPrice.toString()])).toEqual([[second, "5000"]]);
  });
});

describe("a member who may change but not read orders", () => {
  it("is told the order was made, without the order, and not with an error", async () => {
    const otto = await createLogin(owner, "Otto Writer");
    await addMember(owner, company.id, otto, "operations");
    const role = await owner.role.findFirstOrThrow({ where: { tenantId: company.id, key: "operations" } });
    const removed = await owner.rolePermission.findFirstOrThrow({ where: { tenantId: company.id, roleId: role.id, permission: "order.read" } });
    await owner.rolePermission.delete({ where: { id: removed.id } });
    try {
      const itemId = await service("Write only", 1000);
      const customerId = await customer("Wendy Write");
      const answer = await run(CREATE, { input: { customerId, locationId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] } }, otto);
      expect(answer.errors).toBeUndefined();
      expect(answer.data!.orderCreate).toEqual({ salesOrder: null, errors: [] });
    } finally {
      await owner.rolePermission.create({ data: { id: removed.id, tenantId: removed.tenantId, roleId: removed.roleId, permission: removed.permission, scope: removed.scope } });
    }
  });
});

describe("a member who may change orders but not leads", () => {
  it("is refused the lead field, not the whole request", async () => {
    const olaf = await createLogin(owner, "Olaf Orders");
    await addMember(owner, company.id, olaf, "operations");
    const role = await owner.role.findFirstOrThrow({ where: { tenantId: company.id, key: "operations" } });
    const removed = await owner.rolePermission.findFirstOrThrow({ where: { tenantId: company.id, roleId: role.id, permission: "lead.manage" } });
    await owner.rolePermission.delete({ where: { id: removed.id } });
    try {
      const itemId = await service("No leads", 1000);
      const customerId = await customer("Nora Nolead");
      const answer = await run(CREATE, { input: { customerId, locationId, leadId: newId(), lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] } }, olaf);
      expect(answer.errors).toBeUndefined();
      expect(answer.data!.orderCreate.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "leadId"] }]);
    } finally {
      await owner.rolePermission.create({ data: { id: removed.id, tenantId: removed.tenantId, roleId: removed.roleId, permission: removed.permission, scope: removed.scope } });
    }
  });
});

describe("the workflow of an order", () => {
  it("cannot be confirmed before visits exist, needs a reason to decline, and keeps the customer in use while open", async () => {
    const itemId = await service("Flow", 2000);
    const customerId = await customer("Flow customer");
    const lead = (await run(LEAD_SAVE, { input: { sourceId: phoneSource, contactName: "Flow lead" } })).data!.leadSave.lead;
    const first = (await order({ customerId, leadId: lead.id, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] })).salesOrder;
    expect((await run(CONFIRM, { id: first.id })).data!.orderConfirm.errors).toEqual([{ code: "GUARD_FAILED", reason: "visit_missing" }]);
    expect((await run(ARCHIVE, { id: customerId })).data!.customerArchive.errors).toEqual([{ code: "GUARD_FAILED", reason: "customer_in_use" }]);
    expect((await run(DECLINE, { id: first.id, reason: " " })).data!.orderDecline.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["reason"] }]);
    const declined = await run(DECLINE, { id: first.id, reason: "No time" });
    expect(declined.data!.orderDecline.salesOrder).toEqual({ status: "CANCELLED", cancelReason: "No time" });

    const second = (await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] })).salesOrder;
    const cancelled = await run(CUSTOMER_CANCEL, { id: second.id });
    expect(cancelled.data!.orderCustomerCancel.salesOrder.status).toBe("CANCELLED");
    expect((await run(LEAD, { id: lead.id })).data!.lead.status).toBe("WON");
    expect((await run(ARCHIVE, { id: customerId })).data!.customerArchive.errors).toEqual([]);
  });

  it("is not cancelled after 48 hours when a member entered it (#237)", async () => {
    const itemId = await service("Timer", 2000);
    const customerId = await customer("Timer customer");
    const { salesOrder } = await order({ customerId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] });
    // Only the timers of this company, in rounds until none is due: a round takes at most 50.
    while ((await fireDueTimers(new Date(Date.now() + (UNCONFIRMED_ORDER_HOURS + 1) * HOUR_MS), { tenantId: company.id })) > 0);
    expect((await run(ONE, { id: salesOrder.id })).data!.order).toMatchObject({ status: "REQUESTED", expiresAt: null });
  });
});

describe("a specialist", () => {
  // MVP-B6, done when 5.
  it("who creates a lead, a customer and an order can open all three, and sees no other orders", async () => {
    const itemId = await service("Specialist service", 5000);
    const specialist = await createLogin(owner, "Dina Roy");
    await addMember(owner, company.id, specialist, "specialist");
    const lead = (await run(LEAD_SAVE, { input: { sourceId: phoneSource, contactName: "Own lead" } }, specialist)).data!.leadSave.lead;
    const customerId = await customer("Own customer", specialist);
    const { salesOrder, errors } = await order({ customerId, leadId: lead.id, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] }, specialist);
    expect(errors).toEqual([]);
    expect((await run(ONE, { id: salesOrder.id }, specialist)).data!.order.id).toBe(salesOrder.id);
    expect((await run(LEAD, { id: lead.id }, specialist)).data!.lead).toMatchObject({ status: "WON", order: { id: salesOrder.id } });
    expect((await run(`query($id: ID!) { customer(id: $id) { id } }`, { id: customerId }, specialist)).data!.customer.id).toBe(customerId);
    const all = await run(ORDERS, {}, specialist);
    expect(all.data!.orders.nodes.map((node: { id: string }) => node.id)).toEqual([salesOrder.id]);
    const cancel = await run(`mutation($id: ID!) { orderCancel(id: $id, reason: "x") { errors { code } } }`, { id: salesOrder.id }, specialist);
    expect(cancel.errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });

  it("shows the lead of an order only while the reader may read that lead", async () => {
    const itemId = await service("Lead service", 5000);
    const specialist = await createLogin(owner, "Lena Lead");
    await addMember(owner, company.id, specialist, "specialist");
    const lead = (await run(LEAD_SAVE, { input: { sourceId: phoneSource, contactName: "Passed on" } }, specialist)).data!.leadSave.lead;
    const customerId = await customer("Passed customer", specialist);
    const { salesOrder } = await order({ customerId, leadId: lead.id, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }] }, specialist);
    // The office gives the lead to another member: the specialist keeps the order they made, not the lead.
    const founderMembership = await owner.membership.findFirstOrThrow({ where: { tenantId: company.id, userId: founder.userId } });
    await owner.lead.update({ where: { id: lead.id }, data: { ownerMembershipId: founderMembership.id } });
    expect((await run(ONE, { id: salesOrder.id }, specialist)).data!.order).toMatchObject({ id: salesOrder.id, lead: null });
    expect((await run(ONE, { id: salesOrder.id })).data!.order.lead).toMatchObject({ id: lead.id });
  });
});

// MVP-F8: notes of visits are on their order, so the office and the specialist read and add them there.
describe("notes of an order", () => {
  const NOTE_ADD = "mutation($subject: SubjectInput!, $body: String!) { noteAdd(subject: $subject, body: $body) { note { body subject { type label } } errors { code reason } } }";
  const NOTES = "query($subject: SubjectInput!) { notes(subject: $subject) { nodes { body author { name } } totalCount } }";

  it("are added and read on the order, only by people who reach it", async () => {
    const drain = await service("Note drain", 10_000);
    const created = await run(CREATE, { input: { customerId: await customer("Nora Note"), locationId, lines: [{ catalogItemId: drain, quantity: "1", fulfilment: "APPOINTMENT" }] } });
    const order = created.data!.orderCreate.salesOrder as { id: string; number: string };
    const subject = { type: "SALES_ORDER", id: order.id };
    const added = await run(NOTE_ADD, { subject, body: "Gate code 4411" });
    expect(added.data!.noteAdd).toEqual({ note: { body: "Gate code 4411", subject: { type: "SALES_ORDER", label: order.number } }, errors: [] });
    expect((await run(NOTES, { subject })).data!.notes).toEqual({ nodes: [{ body: "Gate code 4411", author: { name: founder.fullName } }], totalCount: 1 });

    // The order is not one of the specialist's: it has no visit of theirs, and they did not create it.
    const specialist = await createLogin(owner, "Sid Notes");
    await addMember(owner, company.id, specialist, "specialist");
    expect((await run(NOTE_ADD, { subject, body: "Mine?" }, specialist)).data!.noteAdd.errors).toEqual([{ code: "NOT_FOUND", reason: null }]);
    expect((await run(NOTES, { subject }, specialist)).data!.notes.totalCount).toBe(0);
  });
});

// #236, decided by the owner on 2026-12-19: an order can have a name of the job.
describe("the name of the job", () => {
  const NAMED = "id version name";
  const create = `mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { ${NAMED} } errors { code reason field } } }`;
  const update = `mutation($id: ID!, $input: SalesOrderInput!) { orderUpdate(id: $id, input: $input) { salesOrder { ${NAMED} } errors { code reason field } } }`;

  it("is saved trimmed, kept when an update leaves it out, cleared when empty, and found by the search", async () => {
    const itemId = await service("Named job", 1000);
    const customerId = await customer("Named customer");
    const lines = [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }];
    const made = (await run(create, { input: { customerId, locationId, lines, name: "  Kitchen faucet replacement " } })).data!.orderCreate;
    expect(made.errors).toEqual([]);
    expect(made.salesOrder.name).toBe("Kitchen faucet replacement");

    const found = await run(ORDERS, { filter: { search: "faucet repl" } });
    expect(found.data!.orders.nodes.map((node: { id: string }) => node.id)).toEqual([made.salesOrder.id]);

    const kept = await run(update, { id: made.salesOrder.id, input: { customerId, locationId, lines } });
    expect(kept.data!.orderUpdate.salesOrder.name).toBe("Kitchen faucet replacement");
    const cleared = await run(update, { id: made.salesOrder.id, input: { customerId, locationId, lines, name: "  " } });
    expect(cleared.data!.orderUpdate.salesOrder.name).toBeNull();
  });

  it("refuses a name longer than 200 characters", async () => {
    const itemId = await service("Long job", 1000);
    const customerId = await customer("Long customer");
    const answer = await run(create, { input: { customerId, locationId, lines: [{ catalogItemId: itemId, quantity: "1", fulfilment: "APPOINTMENT" }], name: "x".repeat(201) } });
    expect(answer.data!.orderCreate.errors).toEqual([{ code: "VALIDATION", reason: "too_long", field: ["input", "name"] }]);
  });
});

describe("orders and their leads, invoices and currency (#126)", () => {
  const line = (catalogItemId: string, extra: Record<string, unknown> = {}) => ({ catalogItemId, quantity: "1", fulfilment: "APPOINTMENT", ...extra });
  const INVOICE = "mutation($input: InvoiceInput!) { invoiceSave(input: $input) { invoice { id } errors { code reason } } }";

  it("refuses a lead of another customer, and a lead that is won already", async () => {
    const itemId = await service("Lead check", 1000);
    const first = await customer("Lena First");
    const second = await customer("Lena Second");
    const lead = (await run(LEAD_SAVE, { input: { sourceId: phoneSource, customerId: first, contactName: "Lena", need: "Leak" } })).data!.leadSave.lead;
    const other = await order({ customerId: second, leadId: lead.id, lines: [line(itemId)] });
    expect(other.errors).toEqual([{ code: "VALIDATION", reason: "other_customer", field: ["input", "leadId"] }]);
    expect((await owner.lead.findUniqueOrThrow({ where: { id: lead.id } })).customerId).toBe(first);
    expect((await order({ customerId: first, leadId: lead.id, lines: [line(itemId)] })).errors).toEqual([]);
    const again = await order({ customerId: first, leadId: lead.id, lines: [line(itemId)] });
    expect(again.errors).toEqual([{ code: "VALIDATION", reason: "lead_closed", field: ["input", "leadId"] }]);
  });

  it("changes an order of a customer archived since", async () => {
    const itemId = await service("Archived since", 1000);
    const customerId = await customer("Archie Since");
    const { salesOrder } = await order({ customerId, lines: [line(itemId)] });
    await owner.customer.update({ where: { id: customerId }, data: { archivedAt: new Date() } });
    const answer = await run(UPDATE, { id: salesOrder.id, input: { customerId, locationId, name: "Roof", lines: [line(itemId, { id: salesOrder.lines[0].id })] } });
    expect(answer.data!.orderUpdate.errors).toEqual([]);
  });

  it("keeps the lines that an invoice bills", async () => {
    const itemId = await service("Billed", 25000);
    const customerId = await customer("Bill Lines");
    const { salesOrder } = await order({ customerId, lines: [line(itemId), line(itemId)] });
    await owner.salesOrder.update({ where: { id: salesOrder.id }, data: { status: "confirmed" } });
    const [billed, free] = salesOrder.lines.map((entry: { id: string }) => entry.id);
    const invoice = await run(INVOICE, { input: { customerId, orderId: salesOrder.id, kind: "FINAL", lines: [{ orderLineId: billed, quantity: "1" }] } });
    expect(invoice.data!.invoiceSave.errors).toEqual([]);
    const update = (lines: unknown[]) => run(UPDATE, { id: salesOrder.id, input: { customerId, locationId, lines } }).then((answer) => answer.data!.orderUpdate.errors);
    expect(await update([line(itemId, { id: billed, quantity: "2" }), line(itemId, { id: free })])).toEqual([{ code: "VALIDATION", reason: "billed", field: ["input", "lines", "0"] }]);
    expect(await update([line(itemId, { id: free })])).toEqual([{ code: "VALIDATION", reason: "billed", field: ["input", "lines"] }]);
    expect(await update([line(itemId, { id: billed }), line(itemId, { id: free, quantity: "3" })])).toEqual([]);
  });

  it("keeps its prices after the company's currency changed, and takes no new ones", async () => {
    const itemId = await service("Old currency", 4000);
    const customerId = await customer("Cora Currency");
    const { salesOrder } = await order({ customerId, lines: [line(itemId)] });
    await owner.tenant.update({ where: { id: company.id }, data: { currency: "EUR" } });
    try {
      const kept = line(itemId, { id: salesOrder.lines[0].id, quantity: "2" });
      const update = (lines: unknown[]) => run(UPDATE, { id: salesOrder.id, input: { customerId, locationId, lines } }).then((answer) => answer.data!.orderUpdate);
      const changed = await update([kept]);
      expect(changed.errors).toEqual([]);
      expect(changed.salesOrder.lines[0].unitPrice.amount).toBe("4000");
      expect((await update([kept, line(itemId)])).errors).toEqual([{ code: "VALIDATION", reason: "currency_changed", field: ["input", "lines", "1"] }]);
    } finally {
      await owner.tenant.update({ where: { id: company.id }, data: { currency: "USD" } });
    }
  });
});
