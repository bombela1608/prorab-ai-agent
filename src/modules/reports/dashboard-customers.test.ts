import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { CREATED_EVENT, PAYMENT } from "@/platform/transitions";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { TOP_CUSTOMERS_MAX } from "./dashboard-customers";
import { monthsToCompare } from "./rules";

// PILOT-F7.D23: the block Customers. Done when: the sum of a top customer equals the sum of their payments list;
// refunded money is subtracted; an archived customer is not listed. The new customers equal the customers list.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const DAY_MS = 86_400_000;

const BLOCK = `query($period: DateRange!) {
  ownerDashboard(period: $period) {
    newCustomers { count change from to }
    topCustomers { customer { id displayName } amount { amount currency } from to }
  }
}`;
const PAYMENTS = "query($customerId: ID, $status: [PaymentStatus!], $period: DateTimeRange) { payments(customerId: $customerId, status: $status, period: $period, first: 100) { nodes { amount { amount } } } }";
const CUSTOMERS = "query($filter: CustomerFilter) { customers(filter: $filter, first: 100) { totalCount } }";

type Top = { customer: { id: string; displayName: string }; amount: { amount: string; currency: string }; from: string; to: string };
type Block = { newCustomers: { count: number; change: string | null; from: string; to: string } | null; topCustomers: Top[] | null };

let boss: TestLogin;
let shop: { id: string; slug: string };
const ids: Record<string, string> = {};
const run = (login: TestLogin, query: string, variables: Record<string, unknown> = {}) => staff(shop.slug, login.cookie, query, variables);
const today = new Date().toISOString().slice(0, 10);
const block = async (login = boss) => {
  const answer = await run(login, BLOCK, { period: { from: today, to: today } });
  expect(answer.errors).toBeUndefined();
  return answer.data!.ownerDashboard as Block;
};

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  boss = await createLogin(owner, "Cyd Customers");
  shop = await createStaffCompany(owner, boss);
  const tenantId = shop.id;
  const customer = async (key: string, fields: { archivedAt?: Date; createdAt?: Date } = {}) => {
    ids[key] = newId();
    await owner.customer.create({ data: { id: ids[key], tenantId, kind: "person", displayName: key, ...fields } });
  };
  const payment = async (key: string, amount: number, status = "succeeded", daysAgo = 1) => {
    const id = newId();
    const createdAt = new Date(Date.now() - daysAgo * DAY_MS);
    await owner.payment.create({ data: { id, tenantId, customerId: ids[key], method: "cash", status, amount: BigInt(amount), currency: "USD", receivedOn: createdAt, idempotencyKey: newId(), createdAt } });
    await owner.stateTransition.create({ data: { id: newId(), tenantId, entityType: PAYMENT.machine, entityId: id, event: CREATED_EVENT, toState: PAYMENT.initial, actorType: "system", eventId: newId(), occurredAt: createdAt } });
  };
  // Six who paid, so one is left out of the five; Ann paid three times, once refunded and once too long ago.
  for (const key of ["Ann", "Ben", "Cat", "Dov", "Eve", "Fay"]) await customer(key);
  await customer("Old", { archivedAt: new Date() });
  await payment("Ann", 30_000);
  await payment("Ann", 20_000, "succeeded", 10);
  await payment("Ann", 99_000, "refunded");
  await payment("Ann", 99_000, "succeeded", 120);
  await payment("Ben", 40_000);
  await payment("Cat", 30_000);
  await payment("Dov", 20_000);
  await payment("Eve", 10_000);
  await payment("Fay", 5_000);
  // The archived customer paid the most, and is still not listed.
  await payment("Old", 900_000);
});

describe("the customers of the dashboard", () => {
  it("lists the five who paid the most in 90 days, each the sum of their payments list, refunds and archived left out", async () => {
    const top = (await block()).topCustomers!;
    expect(top.map((row) => row.customer.displayName)).toEqual(["Ann", "Ben", "Cat", "Dov", "Eve"]);
    expect(top).toHaveLength(TOP_CUSTOMERS_MAX);
    expect(top[0].amount.amount).toBe("50000");
    for (const row of top) {
      const list = await run(boss, PAYMENTS, { customerId: row.customer.id, status: ["SUCCEEDED", "PARTIALLY_REFUNDED"], period: { from: row.from, to: row.to } });
      const sum = (list.data!.payments.nodes as { amount: { amount: string } }[]).reduce((total, node) => total + BigInt(node.amount.amount), BigInt(0));
      expect(row.amount.amount, row.customer.displayName).toBe(String(sum));
    }
  });

  it("counts the new customers of this month as the customers list created in it", async () => {
    const { newCustomers } = await block();
    const list = await run(boss, CUSTOMERS, { filter: { created: { from: newCustomers!.from, to: newCustomers!.to } } });
    expect(newCustomers!.count).toBe(list.data!.customers.totalCount);
    // Six customers made now, the archived one left out, as the list leaves it out.
    expect(newCustomers!.count).toBe(6);
  });

  it("is null for a person who may not read customers or payments", async () => {
    const hr = await createLogin(owner, "Hal HR");
    await addMember(owner, shop.id, hr, "hr");
    const answer = await block(hr);
    expect(answer.newCustomers).toBeNull();
    expect(answer.topCustomers).toBeNull();
  });
});

describe("the months to compare", () => {
  it("are this month so far and the same days of last month, cut at its last day", () => {
    expect(monthsToCompare("2026-12-21")).toEqual({ now: { from: "2026-12-01", to: "2026-12-21" }, before: { from: "2026-11-01", to: "2026-11-21" } });
    expect(monthsToCompare("2027-03-31")).toEqual({ now: { from: "2027-03-01", to: "2027-03-31" }, before: { from: "2027-02-01", to: "2027-02-28" } });
    expect(monthsToCompare("2027-01-15")).toEqual({ now: { from: "2027-01-01", to: "2027-01-15" }, before: { from: "2026-12-01", to: "2026-12-15" } });
  });
});
