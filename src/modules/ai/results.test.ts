import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { DAY_MS } from "@/platform/time/units";
import { addDays, dateInZone, dayInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createdWith } from "../../../test/history";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { MICROS_PER_USD } from "./rules";

// aiResults (PILOT-B3, shown by the block Assistant of PILOT-F7.D20): conversations of customers in a period without
// spam, those that AI answered alone, those handed to a person, orders booked in a conversation, by day in the company's
// time zone; the cost of today against the daily limit only for billing.read.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const ZONE = "America/Chicago";
const RESULTS = `query($period: DateTimeRange!) { aiResults(period: $period) {
  conversations solvedAlone handedOver bookings days { date conversations solvedAlone handedOver } costToday { spent limit } } }`;

let founder: TestLogin;
let operations: TestLogin;
let company: { id: string; slug: string };
let other: { id: string; slug: string };
let otherFounder: TestLogin;
let customerId: string;
let locationId: string;
let today: string;

/** Noon of a day relative to today, in the company's zone. */
const noonOf = (day: number) => zonedToUtcOrThrow(addDays(today, day), "12:00", ZONE);

/** A conversation of a customer at noon of a day, with an answer of AI and a handover if asked. */
async function conversation(day: number, options: { ai?: boolean; handoff?: boolean; spam?: boolean; audience?: string; tenantId?: string } = {}) {
  const id = newId();
  const tenantId = options.tenantId ?? company.id;
  const at = noonOf(day);
  await createdWith(
    owner,
    { tenantId, entityType: "conversation", id, status: "ai_active", occurredAt: at },
    owner.conversation.create({
      data: { id, tenantId, audience: options.audience ?? "customer", status: "ai_active", isSpam: options.spam ?? false, lastMessageAt: at, createdAt: at, updatedAt: at },
    }),
  );
  await owner.message.create({ data: { id: newId(), tenantId, conversationId: id, authorType: "customer", channel: "web", body: "Hello", createdAt: at } });
  if (options.ai) await owner.message.create({ data: { id: newId(), tenantId, conversationId: id, authorType: "ai", channel: "web", body: "Hi", createdAt: at } });
  if (options.handoff) await owner.handoff.create({ data: { id: newId(), tenantId, conversationId: id, reason: "requested", summary: "A person, please.", requestedAt: at } });
  return id;
}

/** An order made at noon of a day, booked in a conversation or not. */
async function order(day: number, conversationId: string | null) {
  const at = noonOf(day);
  const id = newId();
  await createdWith(
    owner,
    { tenantId: company.id, entityType: "sales_order", id, status: "requested", occurredAt: at },
    owner.salesOrder.create({
      data: { id, tenantId: company.id, number: `SO-${newId().slice(-8)}`, customerId, locationId, subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: conversationId ? "visitor" : "member", conversationId, createdAt: at, updatedAt: at },
    }),
  );
}

const week = () => ({ from: zonedToUtcOrThrow(addDays(today, -6), "00:00", ZONE).toISOString(), to: dayInZone(new Date(), ZONE).to.toISOString() });

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Ada Assist");
  company = await createStaffCompany(owner, founder);
  operations = await createLogin(owner, "Otto Ops");
  await addMember(owner, company.id, operations, "operations");
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  today = dateInZone(new Date(), ZONE);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  customerId = newId();
  await owner.customer.create({ data: { id: customerId, tenantId: company.id, kind: "person", displayName: "Cy Chat" } });

  await conversation(-2, { ai: true });
  await conversation(-2, { ai: true, handoff: true });
  await conversation(-1, { handoff: true });
  await conversation(0, { ai: true });
  await conversation(0, { spam: true, ai: true });
  await conversation(0, { audience: "staff", ai: true });
  // Outside the week.
  await conversation(-8, { ai: true });
  const booked = await conversation(-1, { ai: true });
  await order(-1, booked);
  await order(-1, null);
  await order(-9, booked);
  // Today's cost, and one of yesterday that does not count.
  const agent = await owner.aiAgent.findFirstOrThrow({ where: { tenantId: company.id } });
  const run = (at: Date, usd: number, tenantId = company.id, aiAgentId = agent.id) =>
    owner.aiRun.create({
      data: { id: newId(), tenantId, aiAgentId, model: "fake:written", promptVersion: "test", outcome: "replied", inputTokens: 1, outputTokens: 1, costMicros: BigInt(usd * MICROS_PER_USD), latencyMs: 1, createdAt: at },
    });
  await run(new Date(), 0.25);
  await run(new Date(Date.now() - 2 * DAY_MS), 0.5);

  // A second company with its own conversations and cost, which the first never counts.
  otherFounder = await createLogin(owner, "Bo Other");
  other = await createStaffCompany(owner, otherFounder);
  await owner.tenant.update({ where: { id: other.id }, data: { timeZone: ZONE } });
  await conversation(0, { ai: true, handoff: true, tenantId: other.id });
  await conversation(-1, { ai: true, tenantId: other.id });
  const otherAgent = await owner.aiAgent.findFirstOrThrow({ where: { tenantId: other.id } });
  await run(new Date(), 0.5, other.id, otherAgent.id);
});

describe("aiResults", () => {
  it("counts the week's conversations of customers, those AI answered alone, those handed over and the bookings, by day", async () => {
    const results = (await staff(company.slug, founder.cookie, RESULTS, { period: week() })).data!.aiResults;
    expect(results).toMatchObject({ conversations: 5, solvedAlone: 3, handedOver: 2, bookings: 1 });
    expect(results.days).toHaveLength(7);
    expect(results.days[0].date).toBe(addDays(today, -6));
    expect(results.days.at(-1)).toEqual({ date: today, conversations: 1, solvedAlone: 1, handedOver: 0 });
    expect(results.days.at(-2)).toEqual({ date: addDays(today, -1), conversations: 2, solvedAlone: 1, handedOver: 1 });
    expect(results.days.at(-3)).toEqual({ date: addDays(today, -2), conversations: 2, solvedAlone: 1, handedOver: 1 });
  });

  it("shows the cost of today against the daily limit to the owner, and to no one without billing.read", async () => {
    const own = (await staff(company.slug, founder.cookie, RESULTS, { period: week() })).data!.aiResults;
    expect(own.costToday).toEqual({ spent: "0.2500", limit: "1.0000" });
    const ops = (await staff(company.slug, operations.cookie, RESULTS, { period: week() })).data!.aiResults;
    expect(ops.costToday).toBeNull();
    expect(ops.conversations).toBe(5);
  });

  it("counts only the conversations and cost of its own company", async () => {
    const theirs = (await staff(other.slug, otherFounder.cookie, RESULTS, { period: week() })).data!.aiResults;
    expect(theirs).toMatchObject({ conversations: 2, solvedAlone: 1, handedOver: 1, bookings: 0, costToday: { spent: "0.5000", limit: "1.0000" } });
    const own = (await staff(company.slug, founder.cookie, RESULTS, { period: week() })).data!.aiResults;
    expect(own).toMatchObject({ conversations: 5, costToday: { spent: "0.2500" } });
  });

  it("refuses a period that is too long", async () => {
    const answer = await staff(company.slug, founder.cookie, RESULTS, { period: { from: new Date(Date.now() - 100 * DAY_MS).toISOString(), to: new Date().toISOString() } });
    expect(answer.errors?.[0].extensions?.code).toBe("VALIDATION");
  });
});
