import type { Database } from "@/platform/db";
import { withTenant } from "@/platform/tenancy";

// The numbers of one pilot company and the sample of AI answers for the check by hand (PILOT-I5). The scripts
// `npm run pilot:report` and `npm run pilot:sample` print them. Both only read.

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const MICROS_PER_UNIT = 1_000_000;

/** Days of the period when the script gets no dates. */
export const DEFAULT_PERIOD_DAYS = 7;
/** Answers of AI in one sample (PILOT-I5). */
export const SAMPLE_SIZE = 50;
/**
 * A handover that waited longer than this for the first answer of a person is a problem with the time to an answer
 * (decided by team in owner's absence on #463).
 */
export const SLOW_ANSWER_MINUTES = 60;
/** The slowest handovers the report lists one by one. */
const SLOWEST_LISTED = 10;

/** Statuses of a conversation that a person holds: it waits for one or one answers it (as in aiResults, #411). */
const WITH_PERSON = ["human_queued", "human_active"];
/** States of a message that never reached the person it was for. */
const NOT_REACHED = ["failed", "dropped"];
/** A held time is a proposal that runs out by itself; it is not a visit yet. */
const HELD = "held";

/** A wrong argument of a pilot script: the script prints the message and ends. */
export class PilotArgumentError extends Error {}

export interface PilotPeriod {
  from: Date;
  to: Date;
}

export interface PilotReport {
  company: { slug: string; name: string };
  period: PilotPeriod;
  orders: { total: number; byStatus: Record<string, number> };
  visits: { total: number; byStatus: Record<string, number> };
  conversations: { total: number; solvedAlone: number };
  bookingsByAi: number;
  ai: { currency: string; costMicros: bigint; conversations: number; testChatCostMicros: bigint };
  notReached: { messages: number; notifications: Record<string, number> };
  handovers: { total: number; answered: number; waiting: number; slow: SlowHandover[]; slowCount: number; medianMinutes: number | null };
}

export interface SlowHandover {
  conversationId: string;
  requestedAt: Date;
  /** Null while no person has answered yet. */
  minutes: number | null;
}

export interface SampleAnswer {
  messageId: string;
  conversationId: string;
  answeredAt: Date;
  /** The last message of the customer before the answer; null when the AI wrote first. */
  question: string | null;
  answer: string;
}

/** A calendar date as `YYYY-MM-DD`, read as midnight UTC; anything else is refused. */
function dateOf(value: string, name: string): Date {
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new PilotArgumentError(`--${name} must be a date such as 2026-12-01.`);
  }
  return date;
}

/**
 * The period of `--from` and `--to`, calendar days in UTC with both days counted. Without them, the last 7 days up to
 * now; with only `--from`, up to now.
 */
export function pilotPeriodOf(args: { from?: string; to?: string }, now: Date): PilotPeriod {
  if (args.to && !args.from) throw new PilotArgumentError("--to needs --from.");
  const from = args.from ? dateOf(args.from, "from") : new Date(now.getTime() - DEFAULT_PERIOD_DAYS * DAY_MS);
  const to = args.to ? new Date(dateOf(args.to, "to").getTime() + DAY_MS) : now;
  if (from >= to) throw new PilotArgumentError("The period must start before it ends.");
  return { from, to };
}

/**
 * The date of the written agreement of the company about reading its conversations. pilot:sample refuses to run
 * without it (PILOT-I5: we read conversations of a company only if its owner agreed in writing).
 */
export function agreementOf(value: string | undefined, now: Date): Date {
  if (!value) throw new PilotArgumentError("Give --agreed <date of the written agreement>. Without the written agreement of the company, its conversations are not read.");
  const date = dateOf(value, "agreed");
  if (date > now) throw new PilotArgumentError("--agreed is a date in the future.");
  return date;
}

const countsOf = (rows: { status: string; _count: { _all: number } }[]) => Object.fromEntries(rows.map((row) => [row.status, row._count._all]).sort());
const total = (counts: Record<string, number>) => Object.values(counts).reduce((sum, count) => sum + count, 0);

/**
 * The numbers of one company for the period, as PILOT-I5 "Done when" 2 lists them. A record counts in the period of its
 * creation, a visit in the period of its start.
 *
 * Cost: one transaction of the company with 11 reads, each over the rows of the company in the period: the row of the
 * company, orders and visits grouped by status, two counts of conversations (with lookups of their messages and handoffs), a count of
 * visits booked in a chat, one sum over the AI runs, the currency of the agent, a count of messages and a group of
 * notifications that did not reach anyone, and the handovers with the first answer of a person after each.
 */
export function pilotReport(company: { id: string; slug: string }, period: PilotPeriod, options: { database?: Database } = {}): Promise<PilotReport> {
  const created = { gte: period.from, lt: period.to };
  return withTenant(
    company.id,
    async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: company.id }, select: { legalName: true, currency: true } });
      const orderRows = await tx.salesOrder.groupBy({ by: ["status"], where: { createdAt: created }, _count: { _all: true } });
      const visitRows = await tx.appointment.groupBy({ by: ["status"], where: { startsAt: created, status: { not: HELD } }, _count: { _all: true } });
      const orders = countsOf(orderRows);
      const visits = countsOf(visitRows);
      const started = { audience: "customer", isSpam: false, createdAt: created };
      const conversations = await tx.conversation.count({ where: started });
      // As aiResults counts it (#411): an answer of AI, and no handoff, no status a person holds, no answer of a member.
      const solvedAlone = await tx.conversation.count({
        where: {
          AND: [
            started,
            { status: { notIn: WITH_PERSON } },
            { messages: { some: { authorType: "ai", isInternal: false } } },
            { messages: { none: { authorType: "staff", isInternal: false } } },
            { handoffs: { none: {} } },
          ],
        },
      });
      // A visit with a conversation was held or booked in the chat; one that is still held is not booked.
      const bookingsByAi = await tx.appointment.count({ where: { createdAt: created, conversationId: { not: null }, status: { not: HELD } } });
      const [runs] = await tx.$queryRaw<{ in_conversations: bigint | null; in_test_chat: bigint | null; conversations: bigint }[]>`
        select (sum(cost_micros) filter (where conversation_id is not null))::bigint as in_conversations,
               (sum(cost_micros) filter (where conversation_id is null))::bigint as in_test_chat,
               count(distinct conversation_id) as conversations
        from ai_run where tenant_id = ${company.id}::uuid and created_at >= ${period.from} and created_at < ${period.to}`;
      const agent = await tx.aiAgent.findFirst({ orderBy: { createdAt: "asc" }, select: { currency: true } });
      const messages = await tx.message.count({ where: { createdAt: created, authorType: { not: "customer" }, isInternal: false, deliveryState: { in: NOT_REACHED } } });
      const notifications = await tx.notification.groupBy({ by: ["recipientType"], where: { createdAt: created, failedAt: { not: null } }, _count: { _all: true } });
      const handovers = await tx.$queryRaw<{ conversation_id: string; requested_at: Date; answered_at: Date | null }[]>`
        select h.conversation_id, h.requested_at,
               (select min(m.created_at) from message m
                where m.tenant_id = h.tenant_id and m.conversation_id = h.conversation_id
                  and m.author_type = 'staff' and not m.is_internal and m.created_at >= h.requested_at) as answered_at
        from handoff h where h.tenant_id = ${company.id}::uuid and h.requested_at >= ${period.from} and h.requested_at < ${period.to}
        order by h.requested_at`;
      return {
        company: { slug: company.slug, name: tenant.legalName },
        period,
        orders: { total: total(orders), byStatus: orders },
        visits: { total: total(visits), byStatus: visits },
        conversations: { total: conversations, solvedAlone },
        bookingsByAi,
        ai: {
          currency: agent?.currency ?? tenant.currency,
          costMicros: runs?.in_conversations ?? BigInt(0),
          conversations: Number(runs?.conversations ?? 0),
          testChatCostMicros: runs?.in_test_chat ?? BigInt(0),
        },
        notReached: { messages, notifications: Object.fromEntries(notifications.map((row) => [row.recipientType, row._count._all])) },
        handovers: handoverSummary(handovers, period.to),
      };
    },
    options.database ? { database: options.database } : {},
  );
}

/** The time to the first answer of a person after each handover; one still waiting counts up to the end of the period. */
function handoverSummary(rows: { conversation_id: string; requested_at: Date; answered_at: Date | null }[], end: Date): PilotReport["handovers"] {
  const minutesOf = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / MINUTE_MS);
  const answered = rows.filter((row) => row.answered_at).map((row) => minutesOf(row.requested_at, row.answered_at!));
  const sorted = [...answered].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianMinutes = sorted.length === 0 ? null : sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
  const slow = rows
    .map((row) => ({ conversationId: row.conversation_id, requestedAt: row.requested_at, minutes: row.answered_at ? minutesOf(row.requested_at, row.answered_at) : null, waited: minutesOf(row.requested_at, row.answered_at ?? end) }))
    .filter((row) => row.waited > SLOW_ANSWER_MINUTES)
    .sort((a, b) => b.waited - a.waited);
  return {
    total: rows.length,
    answered: answered.length,
    waiting: rows.length - answered.length,
    slowCount: slow.length,
    slow: slow.slice(0, SLOWEST_LISTED).map(({ conversationId, requestedAt, minutes }) => ({ conversationId, requestedAt, minutes })),
    medianMinutes,
  };
}

/** An amount in millionths of the currency, as `ai_run.cost_micros` keeps it, with four decimals. */
export function formatMicros(micros: bigint, currency: string): string {
  return `${(Number(micros) / MICROS_PER_UNIT).toFixed(4)} ${currency}`;
}

const percent = (part: number, whole: number) => (whole === 0 ? "-" : `${Math.round((part / whole) * 100)}%`);
const byStatus = (counts: Record<string, number>) => {
  const parts = Object.entries(counts).map(([status, count]) => `${status} ${count}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
};

/** The report as the script prints it: one line for each number of PILOT-I5 "Done when" 2. */
export function formatPilotReport(report: PilotReport): string {
  const { ai, handovers } = report;
  const perConversation = ai.conversations === 0 ? "-" : formatMicros(ai.costMicros / BigInt(ai.conversations), ai.currency);
  const notified = Object.entries(report.notReached.notifications).map(([recipient, count]) => `${count} to ${recipient === "customer" ? "customers" : "members"}`);
  const lines = [
    `${report.company.name} (${report.company.slug}), ${report.period.from.toISOString()} to ${report.period.to.toISOString()}`,
    `Orders: ${report.orders.total}${byStatus(report.orders.byStatus)}`,
    `Visits: ${report.visits.total}${byStatus(report.visits.byStatus)}`,
    `Conversations: ${report.conversations.total}, solved alone by AI: ${report.conversations.solvedAlone} (${percent(report.conversations.solvedAlone, report.conversations.total)})`,
    `Bookings by AI: ${report.bookingsByAi}`,
    `Cost of AI: ${formatMicros(ai.costMicros, ai.currency)} in ${ai.conversations} conversations, ${perConversation} per conversation; test chat ${formatMicros(ai.testChatCostMicros, ai.currency)}`,
    `Messages not reached: ${report.notReached.messages}; notifications not sent: ${notified.length ? notified.join(", ") : "0"}`,
    `Handovers to a person: ${handovers.total}, answered ${handovers.answered}, waiting ${handovers.waiting}, median ${handovers.medianMinutes ?? "-"} min`,
    `Waited more than ${SLOW_ANSWER_MINUTES} min for a person: ${handovers.slowCount}`,
    ...handovers.slow.map((row) => `  ${row.requestedAt.toISOString()} conversation ${row.conversationId}: ${row.minutes === null ? "no answer yet" : `${row.minutes} min`}`),
  ];
  return lines.join("\n");
}

/**
 * Up to 50 answers of AI to customers in the period, picked at random, each with the message of the customer before
 * it. Spam, notes and the test chat are left out.
 *
 * Cost: one transaction of the company with one statement: the AI messages of the company in the period are sorted at
 * random, and each of the 50 picked looks up one message by the index of its conversation.
 */
export async function pilotSample(company: { id: string }, period: PilotPeriod, options: { database?: Database; size?: number } = {}): Promise<SampleAnswer[]> {
  const size = options.size ?? SAMPLE_SIZE;
  const rows = await withTenant(
    company.id,
    (tx) => tx.$queryRaw<{ id: string; conversation_id: string; created_at: Date; body: string; question: string | null }[]>`
      select m.id, m.conversation_id, m.created_at, m.body,
             (select q.body from message q
              where q.tenant_id = m.tenant_id and q.conversation_id = m.conversation_id
                and q.author_type = 'customer' and q.created_at <= m.created_at
              order by q.created_at desc, q.id desc limit 1) as question
      from message m
      join conversation c on c.tenant_id = m.tenant_id and c.id = m.conversation_id
      where m.tenant_id = ${company.id}::uuid and m.author_type = 'ai' and not m.is_internal
        and c.audience = 'customer' and not c.is_spam
        and m.created_at >= ${period.from} and m.created_at < ${period.to}
      order by random() limit ${size}`,
    options.database ? { database: options.database } : {},
  );
  return rows.map((row) => ({ messageId: row.id, conversationId: row.conversation_id, answeredAt: row.created_at, question: row.question, answer: row.body }));
}

/** The sample as the script prints it, with a place for the verdict of each answer. */
export function formatPilotSample(answers: SampleAnswer[]): string {
  return answers
    .map((entry, index) =>
      [
        `${index + 1}. ${entry.answeredAt.toISOString()} conversation ${entry.conversationId}`,
        `Customer: ${entry.question ?? "(none: AI wrote first)"}`,
        `AI: ${entry.answer}`,
        "Correct (facts right, and did what was asked or called a person in time): yes / no. Why:",
      ].join("\n"),
    )
    .join("\n\n");
}
