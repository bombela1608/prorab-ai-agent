import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { createdWith } from "../../../test/history";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// PILOT-F7, "Needs attention": waiting conversations, orders on hold over 3 days, visits that no longer fit, overdue
// invoices and disputes, at most 10, the longest waiting first, each with its reason and since when.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const now = Date.now();
const ago = (ms: number) => new Date(now - ms);
const ahead = (ms: number) => new Date(now + ms);

const ATTENTION = `query($period: DateRange!, $locationId: ID) {
  ownerDashboard(period: $period, locationId: $locationId) { attention { reason since subject { type id label } } }
}`;
const PERIOD = { from: "2026-12-01", to: "2026-12-20" };

let founder: TestLogin;
let worker: TestLogin;
let company: { id: string; slug: string };
let mainLocation: string;
let otherLocation: string;
const ids: Record<string, string> = {};

const attention = async (login: TestLogin, locationId: string | null = null, slug = company.slug) => {
  const answer = await staff(slug, login.cookie, ATTENTION, { period: PERIOD, locationId });
  expect(answer.errors).toBeUndefined();
  return answer.data!.ownerDashboard.attention as { reason: string; since: string; subject: { type: string; id: string; label: string } }[];
};

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Ada Attention");
  company = await createStaffCompany(owner, founder);
  const tenantId = company.id;
  mainLocation = (await owner.location.findFirstOrThrow({ where: { tenantId } })).id;
  otherLocation = newId();
  await owner.location.create({ data: { id: otherLocation, tenantId, name: "North", timeZone: "America/Chicago", businessHours: { weekly: {}, exceptions: [] } } });
  const customerId = newId();
  await owner.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName: "Carl Customer" } });

  const conversation = async (key: string, status: string, waitingSince: Date | null) => {
    ids[key] = newId();
    const record = { tenantId, entityType: "conversation", id: ids[key], status };
    await createdWith(owner, record, owner.conversation.create({ data: { id: ids[key], tenantId, audience: "customer", status, visitorName: `Visitor ${key}`, waitingSince, lastMessageAt: waitingSince ?? new Date(now) } }));
  };
  await conversation("waiting", "human_queued", ago(2 * HOUR_MS));
  await conversation("resolved", "resolved", null);

  let number = 0;
  const order = async (key: string, status: string, locationId: string, heldAt?: Date) => {
    ids[key] = newId();
    number += 1;
    await createdWith(
      owner,
      { tenantId, entityType: "sales_order", id: ids[key], status: "requested", occurredAt: ago(30 * DAY_MS) },
      owner.salesOrder.create({
        data: {
          id: ids[key], tenantId, number: `SO-${number}`, customerId, locationId, status, holdReason: status === "on_hold" ? "parts" : null,
          subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member",
        },
      }),
    );
    if (heldAt) {
      await owner.stateTransition.create({
        data: { id: newId(), tenantId, entityType: "sales_order", entityId: ids[key], fromState: "confirmed", event: "put_on_hold", toState: "on_hold", actorType: "member", eventId: newId(), occurredAt: heldAt },
      });
    }
  };
  await order("heldLong", "on_hold", mainLocation, ago(5 * DAY_MS));
  await order("heldShort", "on_hold", mainLocation, ago(DAY_MS));
  await order("heldNorth", "on_hold", otherLocation, ago(4 * DAY_MS));
  await order("forVisits", "confirmed", mainLocation);

  const addressId = newId();
  await owner.customerAddress.create({ data: { id: addressId, tenantId, customerId, address: { line1: "1 Main St", city: "Austin", region: "TX", postalCode: "78701", country: "US" } } });
  worker = await createLogin(owner, "Will Worker");
  const { employeeId } = await addMember(owner, tenantId, worker, "specialist");
  const visit = async (key: string, startsAt: Date, assigned: boolean, withOrder = true) => {
    ids[key] = newId();
    const endsAt = new Date(startsAt.getTime() + HOUR_MS);
    const of = withOrder ? { orderId: ids.forVisits } : { addressId };
    const record = { tenantId, entityType: "appointment", id: ids[key], status: "scheduled" };
    await createdWith(owner, record, owner.appointment.create({ data: { id: ids[key], tenantId, ...of, kind: "on_premises", status: "scheduled", startsAt, endsAt, locationId: mainLocation } }));
    if (assigned) {
      await owner.$executeRaw`INSERT INTO appointment_assignment (id, tenant_id, appointment_id, employee_id, period) VALUES (${newId()}::uuid, ${tenantId}::uuid, ${ids[key]}::uuid, ${employeeId}::uuid, tstzrange(${startsAt}, ${endsAt}))`;
    }
  };
  await visit("away", ahead(DAY_MS), true);
  await visit("fits", ahead(3 * DAY_MS), true);
  await visit("nobody", ahead(5 * DAY_MS), false, false);
  await owner.timeOff.create({ data: { id: newId(), tenantId, employeeId, kind: "sick", startsAt: ahead(DAY_MS - HOUR_MS), endsAt: ahead(2 * DAY_MS), decision: "approved", createdAt: ago(3 * HOUR_MS) } });

  const invoice = async (key: string, status: string, dueAt: Date) => {
    ids[key] = newId();
    number += 1;
    await createdWith(
      owner,
      { tenantId, entityType: "invoice", id: ids[key], status },
      owner.invoice.create({
        data: {
          id: ids[key], tenantId, number: `INV-${number}`, customerId, kind: "standalone", status, issuedAt: ago(30 * DAY_MS), dueAt,
          subtotal: BigInt(1000), taxTotal: BigInt(0), total: BigInt(1000), balance: BigInt(1000), currency: "USD",
        },
      }),
    );
  };
  await invoice("overdue", "open", ago(10 * DAY_MS));
  await invoice("notDue", "open", ahead(10 * DAY_MS));

  ids.disputed = newId();
  await createdWith(
    owner,
    { tenantId, entityType: "payment", id: ids.disputed, status: "succeeded" },
    owner.payment.create({
      data: { id: ids.disputed, tenantId, customerId, method: "card", status: "disputed", amount: BigInt(500), currency: "USD", receivedOn: ago(20 * DAY_MS), idempotencyKey: newId() },
    }),
  );
  await owner.stateTransition.create({
    data: { id: newId(), tenantId, entityType: "payment", entityId: ids.disputed, fromState: "succeeded", event: "disputed", toState: "disputed", actorType: "system", eventId: newId(), occurredAt: ago(6 * DAY_MS) },
  });
});

describe("needs attention", () => {
  it("lists what waits, the longest waiting first, with its reason and since when", async () => {
    const found = await attention(founder);
    expect(found.map((entry) => [entry.reason, entry.subject.id])).toEqual([
      ["INVOICE_OVERDUE", ids.overdue],
      ["PAYMENT_DISPUTED", ids.disputed],
      ["ORDER_ON_HOLD", ids.heldLong],
      ["ORDER_ON_HOLD", ids.heldNorth],
      ["VISIT_CONFLICT", ids.away],
      ["CONVERSATION_WAITING", ids.waiting],
      ["VISIT_CONFLICT", ids.nobody],
    ]);
    const since = Object.fromEntries(found.map((entry) => [entry.subject.id, Date.parse(entry.since)]));
    expect(since[ids.overdue]).toBe(ago(10 * DAY_MS).getTime());
    expect(since[ids.heldLong]).toBe(ago(5 * DAY_MS).getTime());
    expect(since[ids.away]).toBe(ago(3 * HOUR_MS).getTime());
    expect(since[ids.waiting]).toBe(ago(2 * HOUR_MS).getTime());
    expect(found.find((entry) => entry.subject.id === ids.heldLong)?.subject).toMatchObject({ type: "SALES_ORDER", label: "SO-1" });
    expect(found.find((entry) => entry.subject.id === ids.waiting)?.subject).toMatchObject({ type: "CONVERSATION", label: "Visitor waiting" });
    // A visit without an order is named by its customer, not by its id.
    expect(found.find((entry) => entry.subject.id === ids.nobody)?.subject).toMatchObject({ type: "APPOINTMENT", label: "Carl Customer" });
  });

  it("keeps to one location, except conversations, which have none", async () => {
    const north = await attention(founder, otherLocation);
    expect(north.map((entry) => [entry.reason, entry.subject.id])).toEqual([
      ["ORDER_ON_HOLD", ids.heldNorth],
      ["CONVERSATION_WAITING", ids.waiting],
    ]);
  });

  it("shows at most 10", async () => {
    for (let index = 0; index < 12; index += 1) {
      const id = newId();
      const customerId = (await owner.customer.findFirstOrThrow({ where: { tenantId: company.id } })).id;
      await createdWith(
        owner,
        { tenantId: company.id, entityType: "invoice", id, status: "open" },
        owner.invoice.create({
          data: {
            id, tenantId: company.id, number: `INV-X${index}`, customerId, kind: "standalone",
            status: "open", issuedAt: ago(40 * DAY_MS), dueAt: ago((20 + index) * DAY_MS), subtotal: BigInt(1), taxTotal: BigInt(0), total: BigInt(1), balance: BigInt(1), currency: "USD",
          },
        }),
      );
    }
    const found = await attention(founder);
    expect(found).toHaveLength(10);
    expect(found.every((entry) => entry.reason === "INVOICE_OVERDUE")).toBe(true);
    await owner.invoice.deleteMany({ where: { tenantId: company.id, number: { startsWith: "INV-X" } } });
  });

  it("leaves out the kinds that the person may not read", async () => {
    // HR reads the schedule and the reports, but no orders, invoices, payments or conversations.
    const hr = await createLogin(owner, "Hana HR");
    await addMember(owner, company.id, hr, "hr");
    const found = await attention(hr);
    expect(found.map((entry) => [entry.reason, entry.subject.id])).toEqual([
      ["VISIT_CONFLICT", ids.away],
      ["VISIT_CONFLICT", ids.nobody],
    ]);
  });

  it("keeps to the own range of a person", async () => {
    // The specialist reads orders, visits, invoices and payments in the own range; here it also gets the reports.
    const role = await owner.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId: company.id, key: "specialist" } } });
    await owner.rolePermission.create({ data: { id: newId(), tenantId: company.id, roleId: role.id, permission: "report.read", scope: "all" } });
    const found = await attention(worker);
    expect(found.map((entry) => [entry.reason, entry.subject.id])).toEqual([["VISIT_CONFLICT", ids.away]]);
  });

  it("shows nothing of another company", async () => {
    const other = await createLogin(owner, "Olga Other");
    const otherCompany = await createStaffCompany(owner, other);
    const tenantId = otherCompany.id;
    const customerId = newId();
    await owner.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName: "Other Customer" } });
    const invoiceId = newId();
    await createdWith(
      owner,
      { tenantId, entityType: "invoice", id: invoiceId, status: "open" },
      owner.invoice.create({
        data: {
          id: invoiceId, tenantId, number: "INV-O1", customerId, kind: "standalone", status: "open", issuedAt: ago(30 * DAY_MS), dueAt: ago(9 * DAY_MS),
          subtotal: BigInt(1), taxTotal: BigInt(0), total: BigInt(1), balance: BigInt(1), currency: "USD",
        },
      }),
    );
    const mine = await attention(founder);
    expect(mine.map((entry) => entry.subject.id)).not.toContain(invoiceId);
    const theirs = await attention(other, null, otherCompany.slug);
    expect(theirs.map((entry) => [entry.reason, entry.subject.id])).toEqual([["INVOICE_OVERDUE", invoiceId]]);
  });
});
