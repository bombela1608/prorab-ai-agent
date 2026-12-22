import { hoursForForm, openIntervalsOn, type BusinessHours } from "@/modules/company/business-hours";
import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { addDays, dateInZone, dayInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { languageModels } from "./model/select";
import { CUSTOMER_AUDIENCE, MICROS_PER_USD, operatingHoursSchema } from "./rules";

// When AI answers (PILOT-B3.5): the assistant is switched on, a model is set, it is within its hours, and the company
// has not used its daily cost. Otherwise conversations go to people. Also whether the office is open, for the visitor.

/** Why AI does not answer now. */
export type AiOff = "switched_off" | "no_model" | "after_hours" | "cost_limit";

/**
 * The reason of the handoff when AI stops in a conversation. A switched off assistant hands over as `after_hours`: AI
 * does not work now, as outside its hours (#441, decided by team in owner's absence).
 */
export const OFF_REASONS: Record<AiOff, string> = { switched_off: "after_hours", no_model: "provider_failure", after_hours: "after_hours", cost_limit: "cost_limit" };

/**
 * Days ahead in which the next opening is looked for. A month covers holidays as exceptions; an office closed longer
 * has no next opening to show.
 */
const OPENING_SEARCH_DAYS = 31;
const MINUTES_PER_HOUR = 60;
/** "24:00", the end of a day, in minutes. */
const END_OF_DAY_MINUTES = 24 * MINUTES_PER_HOUR;

/** Is the office open now, and else when does it open next? `opensAt` is null when open, or when no opening is near. */
export interface OfficeState {
  open: boolean;
  opensAt: Date | null;
}

/** The instant of a local date and a minute of that day, 24:00 being the start of the next day. */
function instantOf(date: string, minute: number, zone: string): Date {
  if (minute >= END_OF_DAY_MINUTES) return zonedToUtcOrThrow(addDays(date, 1), "00:00", zone);
  const time = `${String(Math.floor(minute / MINUTES_PER_HOUR)).padStart(2, "0")}:${String(minute % MINUTES_PER_HOUR).padStart(2, "0")}`;
  return zonedToUtcOrThrow(date, time, zone);
}

/** Open or closed at an instant, by opening hours in a zone. Cost: in memory. */
export function openState(hours: BusinessHours, zone: string, now: Date): OfficeState {
  const today = dateInZone(now, zone);
  for (let day = 0; day <= OPENING_SEARCH_DAYS; day += 1) {
    const date = addDays(today, day);
    for (const interval of openIntervalsOn(hours, date)) {
      if (!Number.isFinite(interval.from) || !Number.isFinite(interval.to)) continue;
      const from = instantOf(date, interval.from, zone);
      const to = instantOf(date, interval.to, zone);
      if (from <= now && now < to) return { open: true, opensAt: null };
      if (from > now) return { open: false, opensAt: from };
    }
  }
  return { open: false, opensAt: null };
}

/** The office is open when one of its active locations is; it opens next at the earliest opening of any. Cost: one read. */
export async function officeState(tx: Transaction, now: Date): Promise<OfficeState> {
  const locations = await tx.location.findMany({ where: { archivedAt: null }, select: { timeZone: true, businessHours: true } });
  let opensAt: Date | null = null;
  for (const location of locations) {
    const state = openState(hoursForForm(location.businessHours), location.timeZone, now);
    if (state.open) return state;
    if (state.opensAt && (!opensAt || state.opensAt < opensAt)) opensAt = state.opensAt;
  }
  return { open: false, opensAt };
}

/** The cost of AI that the company used today, in its time zone, in micro dollars. Cost: one sum over `ai_run` by its index. */
export async function spentToday(tx: Transaction, zone: string, now: Date): Promise<bigint> {
  const { from } = dayInZone(now, zone);
  const sum = await tx.aiRun.aggregate({ where: { createdAt: { gte: from } }, _sum: { costMicros: true } });
  return sum._sum.costMicros ?? BigInt(0);
}

/** Has the company used its daily cost? Cost: one read of the company and one sum. */
export async function overCostLimit(tx: Transaction, tenantId: string, now: Date): Promise<boolean> {
  const { timeZone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timeZone: true } });
  const limit = BigInt(Math.round(config().AI_DAILY_COST_LIMIT * MICROS_PER_USD));
  return (await spentToday(tx, timeZone, now)) >= limit;
}

/**
 * Why AI does not answer for the company now, or null if it does. Runs in withTenant. Cost: one read of the agent; for
 * hours other than "always" one read of the company or of the locations; one read of the company and one sum of today's
 * runs for the cost.
 */
export async function aiOff(tx: Transaction, tenantId: string, now: Date): Promise<AiOff | null> {
  if (!languageModels().main) return "no_model";
  const agent = await tx.aiAgent.findFirst({ where: { audience: CUSTOMER_AUDIENCE, enabled: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { operatingHours: true } });
  if (!agent) return "switched_off";
  const hours = operatingHoursSchema.safeParse(agent.operatingHours);
  // Hours that do not read, as stored before a check, count as always: the owner switched AI on.
  const mode = hours.success ? hours.data : { mode: "always" as const };
  if (mode.mode === "open" || mode.mode === "closed") {
    const { open } = await officeState(tx, now);
    if (open !== (mode.mode === "open")) return "after_hours";
  } else if (mode.mode === "own") {
    const { timeZone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timeZone: true } });
    if (!openState(mode.hours, timeZone, now).open) return "after_hours";
  }
  return (await overCostLimit(tx, tenantId, now)) ? "cost_limit" : null;
}
