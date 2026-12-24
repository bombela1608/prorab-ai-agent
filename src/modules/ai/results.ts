import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import { withTenant } from "@/platform/tenancy";
import { addDays, dateInZone } from "@/platform/time/zones";
import { DAY_MS } from "@/platform/time/units";
import { limitMicros, spentToday } from "./availability";
import { CUSTOMER_AUDIENCE, MICROS_PER_USD } from "./rules";

// `aiResults`: what the assistant did in a period (PILOT-B3, shown on the dashboard by PILOT-F7.D20).

/** The longest period that aiResults counts, so one request stays one cheap read. */
export const AI_RESULTS_DAYS_MAX = 92;
/** The permission that shows the cost of AI: billing.read, which only the owner has by default. */
export const AI_COST_PERMISSION = "billing.read";
/** Digits after the point of a cost in US dollars: one hundredth of a cent. */
const COST_DIGITS = 4;

export interface AiResultDay {
  date: string;
  conversations: number;
  solvedAlone: number;
  handedOver: number;
}

interface DayRow {
  day: string;
  conversations: number;
  solved_alone: number;
  handed_over: number;
}

/** A sum of micro dollars as a Decimal of US dollars. */
export const dollarsOf = (micros: bigint) => (Number(micros) / MICROS_PER_USD).toFixed(COST_DIGITS);

function periodOf(value: unknown): { from: Date; to: Date } {
  const range = (value ?? {}) as { from?: unknown; to?: unknown };
  const from = new Date(String(range.from));
  const to = new Date(String(range.to));
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw new AppError("VALIDATION", "The period ends before it starts.");
  if (to.getTime() - from.getTime() > AI_RESULTS_DAYS_MAX * DAY_MS) throw new AppError("VALIDATION", `The period is longer than ${AI_RESULTS_DAYS_MAX} days.`);
  return { from, to };
}

/**
 * Conversations of customers that started in the period, without spam: all of them, those that AI answered at least
 * once without a handover, and those handed over; each also by day in the company's time zone. Orders booked in a
 * conversation in the period. The cost of today against the daily limit for a reader with billing.read.
 * Cost: one read of the company, one grouped count of conversations, one count of orders, and for the cost two sums.
 */
export async function readAiResults(context: RequestContext, args: { period: unknown }) {
  const { from, to } = periodOf(args.period);
  return withTenant(context.tenantId, async (tx) => {
    const { timeZone } = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { timeZone: true } });
    const rows = await tx.$queryRaw<DayRow[]>`
      select to_char(c.created_at at time zone ${timeZone}, 'YYYY-MM-DD') as day,
        count(*)::int as conversations,
        count(*) filter (where h.id is null and exists (select 1 from message m where m.conversation_id = c.id and m.author_type = 'ai'))::int as solved_alone,
        count(h.id)::int as handed_over
      from conversation c
      left join lateral (select id from handoff where handoff.conversation_id = c.id limit 1) h on true
      where c.created_at >= ${from} and c.created_at < ${to} and not c.is_spam and c.audience = ${CUSTOMER_AUDIENCE}
      group by 1`;
    const byDay = new Map(rows.map((row) => [row.day, row]));
    const days: AiResultDay[] = [];
    const last = dateInZone(new Date(to.getTime() - 1), timeZone);
    for (let date = dateInZone(from, timeZone); date <= last; date = addDays(date, 1)) {
      const row = byDay.get(date);
      days.push({ date, conversations: row?.conversations ?? 0, solvedAlone: row?.solved_alone ?? 0, handedOver: row?.handed_over ?? 0 });
    }
    const sum = (key: keyof Omit<AiResultDay, "date">) => days.reduce((total, day) => total + day[key], 0);
    const bookings = await tx.salesOrder.count({ where: { conversationId: { not: null }, createdAt: { gte: from, lt: to } } });
    const costToday = context.can(AI_COST_PERMISSION)
      ? { spent: dollarsOf(await spentToday(tx, timeZone, context.now)), limit: dollarsOf(limitMicros()) }
      : null;
    return { conversations: sum("conversations"), solvedAlone: sum("solvedAlone"), handedOver: sum("handedOver"), bookings, days, costToday };
  });
}
