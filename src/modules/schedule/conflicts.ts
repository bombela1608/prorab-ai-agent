import type { BusinessHours } from "@/modules/company/business-hours";
import type { Transaction } from "@/platform/db";
import { missingSkills, planOf, shiftsAround } from "./availability";
import { afterLastDay, workWindows } from "./free-time";
import { travelFacts, type TravelScope } from "./travel";

// Why visits no longer fit, as Appointment.conflicts shows them (PILOT-B6). A visit never moves because of a new shift,
// skill or address; the calendar marks it instead. Each reason is added here, so the calendar reads them in one place.

/** An employee of the visit has left the company by the end of the visit, on the day of its location. */
export const EMPLOYEE_LEFT_CONFLICT = "employee_left";
/** The visit leaves too little time to travel from the visit before or to the visit after, for one of its employees. */
export const TRAVEL_TIME_CONFLICT = "travel_time";
/** An employee of the visit does not work for the whole visit: a shift elsewhere, a free day in a week with a shift. */
export const OUTSIDE_HOURS_CONFLICT = "outside_hours";
/** An employee of the visit has time off during it. */
export const TIME_OFF_CONFLICT = "time_off";
/** The employees of the visit together lack a skill that the services of its order need. */
export const SKILL_MISSING_CONFLICT = "skill_missing";

/**
 * Visits that are judged for working time, time off and skills: those that are planned and have not begun. A visit on
 * the way or running is already happening, and a finished or cancelled one cannot be changed any more.
 */
const PLANNED_STATUSES = ["held", "scheduled"];

/** A visit as the checks of its conflicts read it. */
export interface ConflictVisit {
  id: string;
  kind: string;
  status: string;
  addressId: string | null;
  locationId: string;
  orderId: string | null;
  startsAt: Date;
  endsAt: Date;
  holdExpiresAt: Date | null;
  location: { timeZone: string; businessHours: unknown };
  assignments: { employeeId: string }[];
}

/** The facts about visits that the calendar shows: their conflicts, and the minutes of travel to the next visit. */
export interface VisitFit {
  conflicts: string[];
  travelMinutesAfter: number | null;
  /** False while no geocoder is set up: the travel of the visit is not checked. */
  travelChecked: boolean;
}

/**
 * The conflicts of visits and their travel after, by visit id, in the order employee_left, outside_hours, time_off,
 * skill_missing, travel_time. Cost, for all visits together: two queries for travel (travelFacts); if a planned visit
 * has employees, one for who has left, one for shifts and one for time off; if one of them belongs to an order, one for its services, and one each for the
 * skills needed and the skills of the employees when a service needs any. At most eight queries, whatever the number.
 * Judged at the clock of the request, as the commands judge.
 */
export async function visitFits(tx: Transaction, scope: TravelScope, visits: readonly ConflictVisit[]): Promise<Map<string, VisitFit>> {
  const { now } = scope;
  const travel = await travelFacts(tx, scope, visits);
  const planned = visits.filter(
    (visit) => PLANNED_STATUSES.includes(visit.status) && visit.assignments.length > 0 && !(visit.status === "held" && visit.holdExpiresAt && visit.holdExpiresAt <= now),
  );
  const staffing = await staffingConflicts(tx, planned);
  return new Map(
    visits.map((visit) => {
      const facts = travel.get(visit.id);
      const conflicts = [...(staffing.get(visit.id) ?? []), ...(facts?.tooShort ? [TRAVEL_TIME_CONFLICT] : [])];
      return [visit.id, { conflicts, travelMinutesAfter: facts?.minutesAfter ?? null, travelChecked: facts?.checked ?? true }];
    }),
  );
}

/** Working time, time off and skills of the employees of planned visits, as booking checks them (employeeProblem). */
async function staffingConflicts(tx: Transaction, visits: readonly ConflictVisit[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (visits.length === 0) return result;
  const employeeIds = [...new Set(visits.flatMap((visit) => visit.assignments.map((assignment) => assignment.employeeId)))];
  const from = new Date(Math.min(...visits.map((visit) => visit.startsAt.getTime())));
  const to = new Date(Math.max(...visits.map((visit) => visit.endsAt.getTime())));
  // One after the other: the queries share the connection of the transaction.
  const left = new Map(
    (await tx.employee.findMany({ where: { id: { in: employeeIds }, leftOn: { not: null } }, select: { id: true, leftOn: true } })).map((row) => [row.id, row.leftOn!]),
  );
  const shifts = await shiftsAround(tx, employeeIds, from, to);
  const away = await tx.timeOff.findMany({
    where: { employeeId: { in: employeeIds }, startsAt: { lt: to }, endsAt: { gt: from }, decision: { not: "rejected" } },
    select: { employeeId: true, startsAt: true, endsAt: true },
  });
  const skills = await skillGaps(tx, visits);
  for (const visit of visits) {
    const people = visit.assignments.map((assignment) => assignment.employeeId);
    const windows = workWindows({
      hours: visit.location.businessHours as BusinessHours,
      zone: visit.location.timeZone,
      from: visit.startsAt,
      to: visit.endsAt,
      employeeIds: people,
      plan: planOf(shifts, visit.locationId, visit.location.timeZone),
    });
    const conflicts: string[] = [];
    // As booking refuses it: the whole visit must end by the end of the last day, in the time zone of the location.
    const gone = (employeeId: string) => left.has(employeeId) && visit.endsAt.getTime() > afterLastDay(left.get(employeeId)!, visit.location.timeZone).getTime();
    if (people.some(gone)) conflicts.push(EMPLOYEE_LEFT_CONFLICT);
    const works = (employeeId: string) => (windows.get(employeeId) ?? []).some((window) => window.from <= visit.startsAt.getTime() && visit.endsAt.getTime() <= window.to);
    if (!people.every(works)) conflicts.push(OUTSIDE_HOURS_CONFLICT);
    if (away.some((entry) => people.includes(entry.employeeId) && entry.startsAt < visit.endsAt && entry.endsAt > visit.startsAt)) conflicts.push(TIME_OFF_CONFLICT);
    if (skills.has(visit.id)) conflicts.push(SKILL_MISSING_CONFLICT);
    if (conflicts.length > 0) result.set(visit.id, conflicts);
  }
  return result;
}

/** The ids of visits whose employees lack a skill that the services of the order need. Cost: up to three queries. */
async function skillGaps(tx: Transaction, visits: readonly ConflictVisit[]): Promise<Set<string>> {
  const gaps = new Set<string>();
  const ordered = visits.filter((visit) => visit.orderId !== null);
  if (ordered.length === 0) return gaps;
  const lines = await tx.orderLine.findMany({
    where: { orderId: { in: [...new Set(ordered.map((visit) => visit.orderId!))] }, removedAt: null, catalogItemId: { not: null } },
    select: { orderId: true, catalogItemId: true },
  });
  if (lines.length === 0) return gaps;
  const requirements = await tx.serviceRequirement.findMany({
    where: { catalogItemId: { in: [...new Set(lines.map((line) => line.catalogItemId!))] }, skillId: { not: null } },
    select: { catalogItemId: true, skillId: true, quantity: true },
  });
  if (requirements.length === 0) return gaps;
  // What each order needs, as requirementsOf counts it: a skill once, with the larger number of people.
  const needs = new Map<string, Map<string, number>>();
  for (const line of lines) {
    const needed = needs.get(line.orderId) ?? new Map<string, number>();
    for (const row of requirements) {
      if (row.catalogItemId === line.catalogItemId) needed.set(row.skillId!, Math.max(needed.get(row.skillId!) ?? 0, row.quantity));
    }
    needs.set(line.orderId, needed);
  }
  const employeeIds = [...new Set(ordered.flatMap((visit) => visit.assignments.map((assignment) => assignment.employeeId)))];
  const rows = await tx.employeeSkill.findMany({
    where: { employeeId: { in: employeeIds }, skillId: { in: [...new Set(requirements.map((row) => row.skillId!))] } },
    select: { employeeId: true, skillId: true },
  });
  const skills = new Map<string, Set<string>>(employeeIds.map((employeeId) => [employeeId, new Set<string>()]));
  for (const row of rows) skills.get(row.employeeId)!.add(row.skillId);
  for (const visit of ordered) {
    const needed = needs.get(visit.orderId!);
    const people = visit.assignments.map((assignment) => assignment.employeeId);
    if (needed && needed.size > 0 && missingSkills(needed, people, skills).length > 0) gaps.add(visit.id);
  }
  return gaps;
}
