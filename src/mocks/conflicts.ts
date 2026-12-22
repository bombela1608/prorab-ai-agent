import type { BusinessHours } from "@/modules/company/business-hours";
import { missingSkills, planOf } from "@/modules/schedule/availability";
import { OUTSIDE_HOURS_CONFLICT, SKILL_MISSING_CONFLICT, TIME_OFF_CONFLICT, TRAVEL_TIME_CONFLICT } from "@/modules/schedule/conflicts";
import { workWindows } from "@/modules/schedule/free-time";
import { gap, type Place, type Stop } from "@/modules/schedule/travel";
import type { MockRecord, Store } from "./store";

// Appointment.conflicts and Appointment.travelMinutesAfter in the mock (PILOT-F8.4, #455), with the rules of visitFits
// in src/modules/schedule/conflicts.ts and travelFacts in src/modules/schedule/travel.ts. The mock has no positions of
// addresses, so travel between two places is the time for an unknown position, as on the server before the worker has
// looked an address up.

/** Visits that take the time of their employees, as `overlaps` of the orders mock counts them. */
const TAKING_TIME = ["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"];
/** Visits that are judged for working time, time off and skills: planned and not begun (PLANNED_STATUSES). */
const PLANNED = ["HELD", "SCHEDULED"];

const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;
const employeesOf = (visit: MockRecord) => ((visit.assignees as { id: string }[] | undefined) ?? []).map((entry) => entry.id);
const at = (value: unknown) => Date.parse(String(value));

/** A hold whose time is over no longer takes time, also before the mock lets it go. */
function takesTime(visit: MockRecord, now: number): boolean {
  if (!TAKING_TIME.includes(String(visit.status))) return false;
  return !(visit.status === "HELD" && visit.holdExpiresAt && at(visit.holdExpiresAt) <= now);
}

function stopOf(store: Store, visit: MockRecord): Stop {
  const kind = String(visit.kind);
  const place: Place =
    kind === "ON_SITE" ? { key: idOf(visit.address) ? `address:${idOf(visit.address)}` : null, position: null } : kind === "ON_PREMISES" ? { key: `location:${idOf(visit.location)}`, position: null } : { key: null, position: null };
  const location = store.get("Location", idOf(visit.location) ?? "");
  return { id: visit.id, startsAt: new Date(at(visit.startsAt)), endsAt: new Date(at(visit.endsAt)), place, timeZone: String(location?.timeZone ?? "UTC") };
}

/** The travel of a visit: minutes to the next visit of the same day, the longest by employee, and whether it fits. */
function travelOf(store: Store, visit: MockRecord, now: number): { minutesAfter: number | null; tooShort: boolean } {
  const result = { minutesAfter: null as number | null, tooShort: false };
  if (!takesTime(visit, now)) return result;
  const self = stopOf(store, visit);
  const others = store.all("Appointment").filter((other) => other.id !== visit.id && takesTime(other, now));
  for (const employeeId of employeesOf(visit)) {
    const theirs = others.filter((other) => employeesOf(other).includes(employeeId));
    const previous = theirs.filter((other) => at(other.endsAt) <= self.startsAt.getTime()).sort((a, b) => at(b.endsAt) - at(a.endsAt))[0];
    const next = theirs.filter((other) => at(other.startsAt) >= self.endsAt.getTime()).sort((a, b) => at(a.startsAt) - at(b.startsAt))[0];
    const after = next ? gap(self, stopOf(store, next)) : null;
    const before = previous ? gap(stopOf(store, previous), self) : null;
    if (after) result.minutesAfter = Math.max(result.minutesAfter ?? 0, after.neededMinutes);
    if ((after && after.neededMinutes > after.freeMinutes) || (before && before.neededMinutes > before.freeMinutes)) result.tooShort = true;
  }
  return result;
}

/** What the services of the order of a visit need: each skill once, with the larger number of people. */
function neededFor(store: Store, visit: MockRecord): Map<string, number> {
  const needed = new Map<string, number>();
  const order = store.get("SalesOrder", idOf(visit.order) ?? "");
  for (const line of (order?.lines as MockRecord[] | undefined) ?? []) {
    const item = store.get("CatalogItem", idOf(line.catalogItem) ?? "");
    for (const row of (item?.requirements as { skill: { id: string } | null; quantity: number }[] | undefined) ?? []) {
      if (row.skill) needed.set(row.skill.id, Math.max(needed.get(row.skill.id) ?? 0, row.quantity));
    }
  }
  return needed;
}

/** Working time, time off and skills of the employees of a planned visit, in the order of the server. */
function staffingOf(store: Store, visit: MockRecord, now: number): string[] {
  const people = employeesOf(visit);
  if (!PLANNED.includes(String(visit.status)) || people.length === 0 || !takesTime(visit, now)) return [];
  const location = store.get("Location", idOf(visit.location) ?? "");
  if (!location) return [];
  const startsAt = at(visit.startsAt);
  const endsAt = at(visit.endsAt);
  const shifts = store
    .all("Shift")
    .filter((shift) => people.includes(idOf(shift.employee) ?? ""))
    .map((shift) => ({ employeeId: idOf(shift.employee)!, locationId: idOf(shift.location)!, startsAt: new Date(at(shift.startsAt)), endsAt: new Date(at(shift.endsAt)) }));
  const windows = workWindows({
    hours: location.businessHours as BusinessHours,
    zone: String(location.timeZone),
    from: new Date(startsAt),
    to: new Date(endsAt),
    employeeIds: people,
    plan: planOf(shifts, location.id, String(location.timeZone)),
  });
  const conflicts: string[] = [];
  const works = (employeeId: string) => (windows.get(employeeId) ?? []).some((window) => window.from <= startsAt && endsAt <= window.to);
  if (!people.every(works)) conflicts.push(OUTSIDE_HOURS_CONFLICT);
  if (store.all("TimeOff").some((entry) => people.includes(idOf(entry.employee) ?? "") && at(entry.startsAt) < endsAt && at(entry.endsAt) > startsAt)) conflicts.push(TIME_OFF_CONFLICT);
  const needed = neededFor(store, visit);
  if (needed.size > 0) {
    const skills = new Map(people.map((employeeId) => [employeeId, new Set(((store.get("Employee", employeeId)?.skills as { id: string }[] | undefined) ?? []).map((entry) => entry.id))]));
    if (missingSkills(needed, people, skills).length > 0) conflicts.push(SKILL_MISSING_CONFLICT);
  }
  return conflicts;
}

/** Why a visit no longer fits, in the order outside_hours, time_off, skill_missing, travel_time, and its travel after. */
export function visitFit(store: Store, visit: MockRecord, now: number = Date.now()): { conflicts: string[]; travelMinutesAfter: number | null } {
  const travel = travelOf(store, visit, now);
  return { conflicts: [...staffingOf(store, visit, now), ...(travel.tooShort ? [TRAVEL_TIME_CONFLICT] : [])], travelMinutesAfter: travel.minutesAfter };
}
