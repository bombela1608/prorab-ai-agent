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

/** Where a visit happens, as `stopOf` on the server: its address, its location, or nowhere for a remote visit. */
function placeOf(kind: string, addressId: string | null, locationId: string | null): Place {
  if (kind === "ON_SITE") return { key: addressId ? `address:${addressId}` : null, position: null };
  return kind === "ON_PREMISES" ? { key: `location:${locationId}`, position: null } : { key: null, position: null };
}

function stopOf(store: Store, visit: MockRecord): Stop {
  const location = store.get("Location", idOf(visit.location) ?? "");
  const place = placeOf(String(visit.kind), idOf(visit.address), idOf(visit.location));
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
function neededFor(store: Store, orderId: string | null): Map<string, number> {
  const needed = new Map<string, number>();
  const order = store.get("SalesOrder", orderId ?? "");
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
  const needed = neededFor(store, idOf(visit.order));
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

/** A visit about to be held or moved, before the store has it at that time. `id` is null for a new one. */
export interface PlannedVisit {
  id: string | null;
  kind: string;
  addressId: string | null;
  locationId: string;
  startsAt: number;
  endsAt: number;
}

/** For each employee, the gaps to their visit before and after on the same day: the minutes needed and free. */
function gapsAround(store: Store, planned: Omit<PlannedVisit, "kind" | "addressId"> & { place: Place }, employeeIds: readonly string[], now: number) {
  const location = store.get("Location", planned.locationId);
  const place = planned.place;
  const self: Stop = { id: planned.id ?? "", startsAt: new Date(planned.startsAt), endsAt: new Date(planned.endsAt), place, timeZone: String(location?.timeZone ?? "UTC") };
  const others = store.all("Appointment").filter((other) => other.id !== planned.id && takesTime(other, now));
  return employeeIds.map((employeeId) => {
    const theirs = others.filter((other) => employeesOf(other).includes(employeeId));
    const previous = theirs.filter((other) => at(other.endsAt) <= planned.startsAt).sort((a, b) => at(b.endsAt) - at(a.endsAt))[0];
    const next = theirs.filter((other) => at(other.startsAt) >= planned.endsAt).sort((a, b) => at(a.startsAt) - at(b.startsAt))[0];
    return { before: previous ? gap(stopOf(store, previous), self) : null, after: next ? gap(self, stopOf(store, next)) : null };
  });
}

/**
 * Why employees at this time would have too little time to travel from their visit before or to their visit after on
 * the same day, as `travelProblem` on the server: GUARD_FAILED `travel_time` with the minutes needed and free.
 */
export function travelRefusal(store: Store, planned: PlannedVisit, employeeIds: readonly string[], now: number = Date.now()) {
  const place = placeOf(planned.kind, planned.addressId, planned.locationId);
  for (const { before, after } of gapsAround(store, { ...planned, place }, employeeIds, now)) {
    for (const between of [before, after]) {
      if (between && between.neededMinutes > between.freeMinutes) {
        return { __typename: "UserError", code: "GUARD_FAILED", reason: TRAVEL_TIME_CONFLICT, message: "There is too little time to travel.", field: null, details: between };
      }
    }
  }
  return null;
}

/**
 * The free time of a visit for these employees, as the mock offers it: null if travel does not fit, else the longest
 * travel from their visit before, which `Slot.travelMinutes` shows. The visit is at the address, or else at the
 * location, as the time choice holds it.
 */
export function slotTravel(store: Store, input: { addressId: string | null; locationId: string; startsAt: number; endsAt: number; exceptId: string | null }, employeeIds: readonly string[], now: number = Date.now()) {
  const place = input.addressId ? placeOf("ON_SITE", input.addressId, input.locationId) : placeOf("ON_PREMISES", null, input.locationId);
  const planned = { id: input.exceptId, place, locationId: input.locationId, startsAt: input.startsAt, endsAt: input.endsAt };
  let minutes = 0;
  for (const { before, after } of gapsAround(store, planned, employeeIds, now)) {
    if ((before && before.neededMinutes > before.freeMinutes) || (after && after.neededMinutes > after.freeMinutes)) return null;
    minutes = Math.max(minutes, before?.neededMinutes ?? 0);
  }
  return { travelMinutes: minutes > 0 ? minutes : null };
}

/**
 * Whether the employees together have the skills that the services of the order need, as `skillProblem` on the
 * server: GUARD_FAILED `skill_missing` with the names of the missing skills, sorted, in `details`.
 */
export function skillRefusal(store: Store, orderId: string | null, employeeIds: readonly string[]) {
  const order = orderId ? store.get("SalesOrder", orderId) : null;
  if (!order) return null;
  const needed = neededFor(store, order.id);
  if (needed.size === 0) return null;
  const skills = new Map(employeeIds.map((employeeId) => [employeeId, new Set(((store.get("Employee", employeeId)?.skills as { id: string }[] | undefined) ?? []).map((entry) => entry.id))]));
  const missing = missingSkills(needed, employeeIds, skills);
  if (missing.length === 0) return null;
  const names = missing.map((id) => String(store.get("Skill", id)?.name ?? id)).sort((a, b) => a.localeCompare(b));
  return { __typename: "UserError", code: "GUARD_FAILED", reason: SKILL_MISSING_CONFLICT, message: "The employees of the visit do not have every skill that it needs.", field: null, details: { skills: names } };
}
