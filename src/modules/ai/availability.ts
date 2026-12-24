import { hoursForForm, openIntervalsOn, type BusinessHours } from "@/modules/company/business-hours";
import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { addDays, dateInZone, dayInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { isDemoCompany } from "@/platform/demo";
import { companyModels } from "./model/company";
import { COST_HOLD_LIFE_MS, CUSTOMER_AUDIENCE, MICROS_PER_USD, operatingHoursSchema, STEP_COST_HOLD_USD } from "./rules";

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

/**
 * The cost of AI that the company used today, in its time zone, in micro dollars, with what running answers hold
 * (ai_cost_hold). Cost: one statement with a sum over `ai_run` and one over `ai_cost_hold`, by their indexes.
 */
export async function spentToday(tx: Transaction, zone: string, now: Date): Promise<bigint> {
  const { from } = dayInZone(now, zone);
  const heldSince = new Date(now.getTime() - COST_HOLD_LIFE_MS);
  // One statement, so one snapshot: a run that saves its cost and drops its hold at the same time is counted once,
  // either as its hold or as its run. Two sums read one after the other could miss both, and a hold beside them
  // would then pass the limit (review of #686: 1,020,000 of 1,000,000 micros, about 1 run in 6).
  const [row] = await tx.$queryRaw<{ spent: bigint }[]>`
    select (select coalesce(sum(cost_micros), 0) from ai_run where created_at >= ${from})
         + (select coalesce(sum(amount_micros), 0) from ai_cost_hold where created_at >= ${heldSince}) as spent`;
  return BigInt(row.spent);
}

export const limitMicros = () => BigInt(Math.round(config().AI_DAILY_COST_LIMIT * MICROS_PER_USD));
const STEP_HOLD_MICROS = BigInt(Math.round(STEP_COST_HOLD_USD * MICROS_PER_USD));

/** Has the company used its daily cost? Cost: one read of the company and two sums. */
export async function overCostLimit(tx: Transaction, tenantId: string, now: Date): Promise<boolean> {
  const { timeZone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timeZone: true } });
  return (await spentToday(tx, timeZone, now)) >= limitMicros();
}

/**
 * Before a call of the model: holds the cost of one more step for the run `holdId`, or says no if the company would go
 * above its daily cost with it (review of #686). A lock of the company's costs makes the check and the hold one step,
 * so runs at the same time see each other's holds: together they spend at most the limit, and a call can only go above
 * its hold. Runs in withTenant. Cost: one advisory lock, a delete of old holds, one read of the company, two sums, one upsert.
 */
export async function holdStepCost(tx: Transaction, tenantId: string, holdId: string, now: Date): Promise<boolean> {
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`ai_cost:${tenantId}`}, 0))`;
  const { timeZone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timeZone: true } });
  await tx.aiCostHold.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - COST_HOLD_LIFE_MS) } } });
  if ((await spentToday(tx, timeZone, now)) + STEP_HOLD_MICROS > limitMicros()) return false;
  await tx.aiCostHold.upsert({
    where: { id: holdId },
    create: { id: holdId, tenantId, amountMicros: STEP_HOLD_MICROS, createdAt: now },
    // The hold lives from its last step, so a long run's hold does not lapse while it still calls the model.
    update: { amountMicros: { increment: STEP_HOLD_MICROS }, createdAt: now },
  });
  return true;
}

/** The run saved its cost: its hold goes. Cost: one delete. */
export async function releaseCostHold(tx: Transaction, holdId: string): Promise<void> {
  await tx.aiCostHold.deleteMany({ where: { id: holdId } });
}

/**
 * Why AI does not answer for the company now, or null if it does. Runs in withTenant. Cost: isDemoCompany; one read of the agent; for
 * hours other than "always" one read of the company or of the locations; one read of the company and one sum of today's
 * runs for the cost.
 */
export async function aiOff(tx: Transaction, tenantId: string, now: Date): Promise<AiOff | null> {
  // A copy of the demo company has no model, so AI counts as switched off there (PILOT-B11).
  if (!(await companyModels(tenantId)).main) return (await isDemoCompany(tenantId)) ? "switched_off" : "no_model";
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
  // The hours follow the clock of the run, as in the build of a demo copy; the cost is always that of the real day
  // (review of #726).
  return (await overCostLimit(tx, tenantId, new Date())) ? "cost_limit" : null;
}
