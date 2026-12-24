import type { Transaction } from "@/platform/db";
import { DAY_MS } from "@/platform/time/units";
import { dateInZone } from "@/platform/time/zones";

// When employees can work, and who can do a service: PILOT-B6 "Free times" in docs/milestones/pilot/backend.md (#445).
// A shift replaces the opening hours for its employee. If an employee has a shift in a week, the days of that week
// without one are free days; a week without any shift uses the opening hours. A week starts on Monday, in the time
// zone of the location. A service can need skills, each with a number of people, and the people of a visit together
// must have them; one person can cover several skills.

/** A span when an employee can work, as instants in ms, the end not included. */
export interface Window {
  from: number;
  to: number;
}

/** The shifts of employees that free times and booking read: the weeks with a shift, and the shifts at one location. */
export interface ShiftPlan {
  /** Mondays, as dates of the location, of the weeks in which each employee has a shift at any location. */
  weeks: Map<string, Set<string>>;
  /** The shifts at the location, by employee, sorted by start. */
  windows: Map<string, Window[]>;
}

/** Days around a period whose shifts decide its weeks: a week reaches 6 days before and after any day in it. */
const WEEK_MARGIN_DAYS = 7;
/** Sunday is 0 in Date; a week starts on Monday, so Monday is 0 days after the start of its week. */
const DAYS_AFTER_MONDAY = [6, 0, 1, 2, 3, 4, 5];

/** The Monday of the week of a date, as a date. */
export function mondayOf(date: string): string {
  const noon = Date.parse(`${date}T12:00:00Z`);
  return new Date(noon - DAYS_AFTER_MONDAY[new Date(noon).getUTCDay()] * DAY_MS).toISOString().slice(0, 10);
}

/** A shift as plans of shifts read it. */
export interface ShiftRow {
  employeeId: string;
  locationId: string;
  startsAt: Date;
  endsAt: Date;
}

/** The shifts of employees that can decide the weeks of a period, by start. Cost: one query. */
export async function shiftsAround(tx: Transaction, employeeIds: readonly string[], from: Date, to: Date): Promise<ShiftRow[]> {
  if (employeeIds.length === 0) return [];
  return tx.shift.findMany({
    where: {
      employeeId: { in: [...new Set(employeeIds)] },
      startsAt: { lt: new Date(to.getTime() + WEEK_MARGIN_DAYS * DAY_MS) },
      endsAt: { gt: new Date(from.getTime() - WEEK_MARGIN_DAYS * DAY_MS) },
    },
    orderBy: { startsAt: "asc" },
    select: { employeeId: true, locationId: true, startsAt: true, endsAt: true },
  });
}

/** The plan of shifts at one location from shifts read before: the weeks with a shift, and the shifts there. */
export function planOf(rows: readonly ShiftRow[], locationId: string, zone: string): ShiftPlan {
  const plan: ShiftPlan = { weeks: new Map(), windows: new Map() };
  for (const row of rows) {
    const weeks = plan.weeks.get(row.employeeId) ?? new Set<string>();
    weeks.add(mondayOf(dateInZone(row.startsAt, zone)));
    plan.weeks.set(row.employeeId, weeks);
    if (row.locationId !== locationId) continue;
    const windows = plan.windows.get(row.employeeId) ?? [];
    windows.push({ from: row.startsAt.getTime(), to: row.endsAt.getTime() });
    plan.windows.set(row.employeeId, windows);
  }
  return plan;
}

/**
 * The shifts of employees around a period: which weeks have one, and those at the location as windows. Cost: one query.
 */
export async function shiftPlan(tx: Transaction, input: { employeeIds: readonly string[]; locationId: string; zone: string; from: Date; to: Date }): Promise<ShiftPlan> {
  return planOf(await shiftsAround(tx, input.employeeIds, input.from, input.to), input.locationId, input.zone);
}

/** The skills that services need, by skill id, with the number of people. Cost: one query. */
export async function requirementsOf(tx: Transaction, catalogItemIds: readonly string[]): Promise<Map<string, number>> {
  const needed = new Map<string, number>();
  if (catalogItemIds.length === 0) return needed;
  const rows = await tx.serviceRequirement.findMany({ where: { catalogItemId: { in: [...new Set(catalogItemIds)] }, skillId: { not: null } }, select: { skillId: true, quantity: true } });
  // Two services that need the same skill need it once: the same people do both, one after the other.
  for (const row of rows) needed.set(row.skillId!, Math.max(needed.get(row.skillId!) ?? 0, row.quantity));
  return needed;
}

/** The skills of employees, by employee id. Cost: one query. */
export async function skillsOf(tx: Transaction, employeeIds: readonly string[], skillIds: readonly string[]): Promise<Map<string, Set<string>>> {
  const skills = new Map<string, Set<string>>(employeeIds.map((employeeId) => [employeeId, new Set<string>()]));
  if (employeeIds.length === 0 || skillIds.length === 0) return skills;
  const rows = await tx.employeeSkill.findMany({ where: { employeeId: { in: [...employeeIds] }, skillId: { in: [...skillIds] } }, select: { employeeId: true, skillId: true } });
  for (const row of rows) skills.get(row.employeeId)?.add(row.skillId);
  return skills;
}

/** The skills of which a group has fewer people than needed. Empty if the group covers them all. */
export function missingSkills(needed: ReadonlyMap<string, number>, group: readonly string[], skills: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  return [...needed].filter(([skillId, quantity]) => group.filter((employeeId) => skills.get(employeeId)?.has(skillId)).length < quantity).map(([skillId]) => skillId);
}

/**
 * Groups tried for one free time at most. The number of groups grows fast with the team; this bounds the cost of a
 * start, and a team of 12 people with the skills still finds every group of up to 3 of them (298 groups).
 */
export const TEAM_SEARCH_MAX = 2_000;

/**
 * The group that must come together when no one person can do the visit alone: the fewest people, then the fewest
 * visits on that day, then by name. Null if the free people cannot cover the skills. `free` is sorted by name.
 */
export function teamFor(
  needed: ReadonlyMap<string, number>,
  free: readonly { id: string; name: string; visits: number }[],
  skills: ReadonlyMap<string, ReadonlySet<string>>,
): string[] | null {
  const useful = free.filter((person) => [...needed.keys()].some((skillId) => skills.get(person.id)?.has(skillId)));
  const largest = Math.min(useful.length, [...needed.values()].reduce((sum, quantity) => sum + quantity, 0));
  let tried = 0;
  for (let size = 1; size <= largest; size += 1) {
    let best: { people: typeof useful; visits: number; names: string } | null = null;
    const pick: number[] = [];
    const walk = (start: number): boolean => {
      if (pick.length === size) {
        tried += 1;
        const people = pick.map((index) => useful[index]);
        if (missingSkills(needed, people.map((person) => person.id), skills).length === 0) {
          const visits = people.reduce((sum, person) => sum + person.visits, 0);
          const names = people.map((person) => person.name).join("\n");
          if (!best || visits < best.visits || (visits === best.visits && names < best.names)) best = { people, visits, names };
        }
        return tried < TEAM_SEARCH_MAX;
      }
      for (let index = start; index < useful.length; index += 1) {
        pick.push(index);
        const goOn = walk(index + 1);
        pick.pop();
        if (!goOn) return false;
      }
      return true;
    };
    const finished = walk(0);
    if (best) return (best as { people: typeof useful }).people.map((person) => person.id);
    if (!finished) return null;
  }
  return null;
}
