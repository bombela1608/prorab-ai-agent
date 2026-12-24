import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { APPOINTMENT, CONVERSATION, CREATED_EVENT, SALES_ORDER } from "@/platform/transitions";
import { countQueries } from "../../../test/count-queries";
import { createLogin, createStaffCompany } from "../../../test/staff";
import {
  agreementOf,
  formatPilotReport,
  formatPilotSample,
  PilotArgumentError,
  pilotPeriodOf,
  pilotReport,
  pilotSample,
  SAMPLE_SIZE,
  SLOW_ANSWER_MINUTES,
} from "./pilot";

// PILOT-I5, "Done when" 2: the numbers of one pilot company for a period, and the sample of AI answers for the check by
// hand. The records are made as the modules store them, in the period and around it.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const MINUTE_MS = 60_000;

const PERIOD = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-11-08T00:00:00Z") };
const IN = new Date("2026-11-03T12:00:00Z");
const BEFORE = new Date("2026-10-30T12:00:00Z");
const after = (minutes: number) => new Date(IN.getTime() + minutes * MINUTE_MS);

let company: { id: string; slug: string };
let other: { id: string; slug: string };
let locationId: string;
let customerId: string;
let agentId: string;
let orderNumber = 0;

afterAll(async () => {
  await owner.$disconnect();
});

/** Gives each record of the flows made here directly its one `created` entry, as the modules do. */
async function giveCreated(tenantId: string) {
  for (const flow of [SALES_ORDER, APPOINTMENT, CONVERSATION]) {
    const rows = await owner.$queryRawUnsafe<{ id: string }[]>(
      `select r.id from "${flow.machine}" r where r.tenant_id = $1::uuid
       and not exists (select 1 from state_transition s where s.entity_type = $2 and s.entity_id = r.id and s.event = $3)`,
      tenantId,
      flow.machine,
      CREATED_EVENT,
    );
    await owner.stateTransition.createMany({
      data: rows.map((row) => ({ id: newId(), tenantId, entityType: flow.machine, entityId: row.id, event: CREATED_EVENT, toState: flow.initial, actorType: "system", eventId: newId(), occurredAt: BEFORE })),
    });
  }
}

const order = (tenantId: string, status: string, createdAt: Date) => {
  orderNumber += 1;
  return owner.salesOrder.create({
    data: { id: newId(), tenantId, number: `SO-P${orderNumber}`, customerId, locationId, status, subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "member", createdAt },
  });
};

const visit = (status: string, startsAt: Date, conversationId: string | null = null) =>
  owner.appointment.create({
    data: {
      id: newId(),
      tenantId: company.id,
      kind: "on_premises",
      status,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS),
      holdExpiresAt: status === "held" ? new Date(startsAt.getTime() - MINUTE_MS) : null,
      locationId,
      conversationId,
      createdAt: startsAt,
    },
  });

type Answer = "ai" | "staff" | "ai-note";
type Shape = { createdAt?: Date; audience?: string; status?: string; spam?: boolean; answers?: Answer[]; tenantId?: string };

/** A conversation of a visitor with the question of the customer and the answers it is given, a minute apart. */
async function conversation({ createdAt = IN, audience = "customer", status = "received", spam = false, answers = [], tenantId = company.id }: Shape) {
  const id = newId();
  await owner.conversation.create({ data: { id, tenantId, audience, status, isSpam: spam, visitorName: "Vera Visitor", lastMessageAt: createdAt, createdAt } });
  await owner.message.create({ data: { id: newId(), tenantId, conversationId: id, authorType: "customer", channel: "web", body: `Question ${id}`, createdAt } });
  for (const [index, answer] of answers.entries()) {
    await owner.message.create({
      data: {
        id: newId(),
        tenantId,
        conversationId: id,
        authorType: answer === "staff" ? "staff" : "ai",
        isInternal: answer === "ai-note",
        channel: "web",
        body: `${answer} answer ${index} of ${id}`,
        deliveryState: "delivered",
        createdAt: new Date(createdAt.getTime() + (index + 1) * MINUTE_MS),
      },
    });
  }
  return id;
}

const handoff = (conversationId: string, requestedAt: Date) =>
  owner.handoff.create({ data: { id: newId(), tenantId: company.id, conversationId, reason: "requested", summary: "Wants a person.", requestedAt, acceptedAt: requestedAt } });

const staffAnswer = (conversationId: string, createdAt: Date, isInternal = false) =>
  owner.message.create({ data: { id: newId(), tenantId: company.id, conversationId, authorType: "staff", isInternal, channel: "web", body: "A person answers.", deliveryState: "delivered", createdAt } });

const aiRun = (conversationId: string | null, costMicros: number, createdAt = IN) =>
  owner.aiRun.create({
    data: { id: newId(), tenantId: company.id, aiAgentId: agentId, conversationId, model: "fake-model", promptVersion: "b3.3", outcome: "replied", inputTokens: 900, outputTokens: 120, costMicros: BigInt(costMicros), latencyMs: 1800, createdAt },
  });

beforeAll(async () => {
  company = await createStaffCompany(owner, await createLogin(owner, "Pia Pilot"));
  other = await createStaffCompany(owner, await createLogin(owner, "Otto Other"));
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  customerId = newId();
  await owner.customer.create({ data: { id: customerId, tenantId: company.id, kind: "person", displayName: "Carl Customer" } });
  agentId = newId();
  await owner.aiAgent.create({ data: { id: agentId, tenantId: company.id, name: "Pilot assistant", audience: "customer", operatingHours: {}, currency: "USD" } });

  // Orders: three in the period, one before it.
  await order(company.id, "requested", IN);
  await order(company.id, "requested", IN);
  await order(company.id, "completed", IN);
  await order(company.id, "requested", BEFORE);

  // Conversations: 6 in the period count; solved alone are the two with an answer of AI and no person.
  const solved = await conversation({ answers: ["ai"] });
  await conversation({ answers: ["ai", "ai"], status: "waiting_customer" });
  await conversation({ answers: ["ai", "staff"] }); // a member answered
  await conversation({ answers: ["ai-note"] }); // only a note
  await conversation({ answers: ["ai"], status: "human_queued" }); // waits for a person
  const handedOver = await conversation({ answers: ["ai"] });
  await handoff(handedOver, after(10));
  await staffAnswer(handedOver, after(10 + 5));
  await conversation({ answers: ["ai"], spam: true }); // spam
  await conversation({ answers: ["ai"], audience: "staff" }); // not a customer
  await conversation({ answers: ["ai"], createdAt: BEFORE }); // before the period
  await conversation({ answers: ["ai"], tenantId: other.id }); // another company

  // Handovers: answered in 5 minutes (above), answered after a note only, and one without an answer.
  const slow = await conversation({ answers: ["ai"] });
  await handoff(slow, after(20));
  await staffAnswer(slow, after(20 + 30), true);
  await staffAnswer(slow, after(20 + SLOW_ANSWER_MINUTES + 25));
  const waiting = await conversation({ answers: ["ai"] });
  await handoff(waiting, after(30));

  // Visits: two in the period (one booked in the chat), a hold, and one before.
  await visit("scheduled", IN, solved);
  await visit("completed", IN);
  await visit("held", IN, solved);
  await visit("scheduled", BEFORE);

  // AI runs: two in conversations, one in the test chat, one before the period.
  await aiRun(solved, 12_000);
  await aiRun(handedOver, 8_000);
  await aiRun(null, 3_000);
  await aiRun(solved, 50_000, BEFORE);

  // Messages that did not reach anyone: an answer that failed, one dropped; a customer message never counts.
  const failed = await conversation({});
  for (const [authorType, deliveryState] of [["staff", "failed"], ["ai", "dropped"], ["customer", "failed"]]) {
    await owner.message.create({ data: { id: newId(), tenantId: company.id, conversationId: failed, authorType, channel: "email", body: "Lost.", deliveryState, createdAt: IN } });
  }
  const member = await owner.membership.findFirstOrThrow({ where: { tenantId: company.id } });
  await owner.notification.create({
    data: { id: newId(), tenantId: company.id, recipientType: "membership", recipientId: member.id, topic: "x", channel: "email", template: "x", dedupKey: newId(), failedAt: IN, createdAt: IN },
  });
  await owner.notification.create({
    data: { id: newId(), tenantId: company.id, recipientType: "membership", recipientId: member.id, topic: "x", channel: "email", template: "x", dedupKey: newId(), sentAt: IN, createdAt: IN },
  });

  await giveCreated(company.id);
  await giveCreated(other.id);
});

describe("pilot:report", () => {
  it("counts each number of the company in the period, and only of this company", async () => {
    const report = await pilotReport(company, PERIOD);
    expect(report.orders).toEqual({ total: 3, byStatus: { completed: 1, requested: 2 } });
    expect(report.visits).toEqual({ total: 2, byStatus: { completed: 1, scheduled: 1 } });
    // 6 of the setup, the one with a late answer, the one still waiting and the one with lost messages.
    expect(report.conversations).toEqual({ total: 9, solvedAlone: 2 });
    expect(report.bookingsByAi).toBe(1);
    expect(report.ai).toEqual({ currency: "USD", costMicros: BigInt(20_000), conversations: 2, testChatCostMicros: BigInt(3_000) });
    expect(report.notReached).toEqual({ messages: 2, notifications: { membership: 1 } });
  });

  it("measures the time from a handover to the first answer of a person to the customer", async () => {
    const { handovers } = await pilotReport(company, PERIOD);
    expect(handovers).toMatchObject({ total: 3, answered: 2, waiting: 1, slowCount: 2, medianMinutes: Math.round((5 + SLOW_ANSWER_MINUTES + 25) / 2) });
    // The longest wait first: the one without an answer waits up to the end of the period.
    expect(handovers.slow.map((row) => row.minutes)).toEqual([null, SLOW_ANSWER_MINUTES + 25]);
  });

  it("prints one line for each number, with the share solved alone and the cost per conversation", async () => {
    const text = formatPilotReport(await pilotReport(company, PERIOD));
    expect(text).toContain("Orders: 3 (completed 1, requested 2)");
    expect(text).toContain("Conversations: 9, solved alone by AI: 2 (22%)");
    expect(text).toContain("Cost of AI: 0.0200 USD in 2 conversations, 0.0100 USD per conversation; test chat 0.0030 USD");
    expect(text).toContain("Messages not reached: 2; notifications not sent: 1 to members");
    expect(text).toContain(`Waited more than ${SLOW_ANSWER_MINUTES} min for a person: 2`);
  });

  it("reads everything in one transaction with 11 reads", async () => {
    const { count } = await countQueries(() => pilotReport(company, PERIOD));
    expect(count.transactions).toBe(1);
    // BEGIN, the setting of the company, the 11 reads, COMMIT.
    expect(count.queries).toBe(14);
  });

  it("takes calendar days with both ends counted, and the last 7 days without dates", () => {
    const now = new Date("2026-12-22T15:00:00Z");
    expect(pilotPeriodOf({ from: "2026-12-01", to: "2026-12-07" }, now)).toEqual({ from: new Date("2026-12-01T00:00:00Z"), to: new Date("2026-12-08T00:00:00Z") });
    expect(pilotPeriodOf({}, now)).toEqual({ from: new Date("2026-12-15T15:00:00Z"), to: now });
    expect(() => pilotPeriodOf({ from: "2026-02-30" }, now)).toThrow(PilotArgumentError);
    expect(() => pilotPeriodOf({ to: "2026-12-07" }, now)).toThrow(PilotArgumentError);
    expect(() => pilotPeriodOf({ from: "2026-12-08", to: "2026-12-07" }, now)).toThrow(PilotArgumentError);
  });
});

describe("pilot:sample", () => {
  it("refuses to run without the date of the written agreement", () => {
    const now = new Date("2026-12-22T15:00:00Z");
    expect(() => agreementOf(undefined, now)).toThrow(PilotArgumentError);
    expect(() => agreementOf(undefined, now)).toThrow(/written agreement/);
    expect(() => agreementOf("2026-12-23", now)).toThrow(PilotArgumentError);
    expect(agreementOf("2026-12-20", now)).toEqual(new Date("2026-12-20T00:00:00Z"));
  });

  it("picks answers of AI to customers in the period, each with the question before it", async () => {
    const answers = await pilotSample(company, PERIOD);
    // 8 customer conversations in the period with answers of AI: 9 answers (one conversation has two); no note,
    // spam, staff chat, earlier answer or other company.
    expect(answers).toHaveLength(9);
    for (const entry of answers) {
      // The conversation with lost messages has a dropped answer of AI after a lost message of the customer.
      const lost = entry.answer === "Lost.";
      expect(entry.answer).toMatch(lost ? /^Lost\.$/ : /^ai answer \d of /);
      expect(entry.question).toBe(lost ? "Lost." : `Question ${entry.conversationId}`);
      expect(entry.answeredAt >= PERIOD.from && entry.answeredAt < PERIOD.to).toBe(true);
    }
    expect(formatPilotSample(answers.slice(0, 1))).toContain("Correct (facts right, and did what was asked or called a person in time): yes / no. Why:");
  });

  it("takes at most the size of a sample, at random", async () => {
    expect(SAMPLE_SIZE).toBe(50);
    const first = await pilotSample(company, PERIOD, { size: 3 });
    expect(first).toHaveLength(3);
    const seen = new Set<string>();
    for (let round = 0; round < 10; round += 1) for (const entry of await pilotSample(company, PERIOD, { size: 3 })) seen.add(entry.messageId);
    expect(seen.size).toBeGreaterThan(3);
  });

  it("reads in one transaction with one statement for the answers", async () => {
    const { count } = await countQueries(() => pilotSample(company, PERIOD));
    expect(count.transactions).toBe(1);
    expect(count.statements.filter((text) => /from message m/.test(text))).toHaveLength(1);
  });
});
